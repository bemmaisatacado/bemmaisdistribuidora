-- Catalog editor is deliberately NOT an administrator. No financial/stock grants.
INSERT INTO public.roles(key,name,description,scope)
VALUES ('platform_catalog_editor','Somente catálogo','Cadastro de produtos em rascunho e mídia, sem aprovação, estoque ou financeiro','platform')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.permissions(key,description) VALUES ('catalog.master.write','Cadastrar Product Master sem acesso comercial ou estoque') ON CONFLICT DO NOTHING;
INSERT INTO public.role_permissions(role_key,permission_key)
VALUES ('platform_catalog_editor','catalog.master.write') ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.is_catalog_editor(_uid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.organization_members m JOIN public.organizations o ON o.id=m.organization_id
 WHERE m.user_id=_uid AND m.status='active' AND m.role_key='platform_catalog_editor' AND o.is_platform AND o.status='active');
$$;
CREATE OR REPLACE FUNCTION public.can_manage_master_catalog(_uid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT public.is_platform_admin(_uid) OR public.is_catalog_editor(_uid);
$$;
REVOKE ALL ON FUNCTION public.is_catalog_editor(uuid),public.can_manage_master_catalog(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.is_catalog_editor(uuid),public.can_manage_master_catalog(uuid) TO authenticated;

-- Reuse the existing implementations; change only these four catalog guards.
-- Fail closed if a required implementation/guard is not present on the target.
DO $$ DECLARE r record; definition text; n integer:=0; BEGIN
 FOR r IN SELECT p.oid,p.proname FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace
 WHERE s.nspname='public' AND p.proname IN ('create_product_master','admin_catalog_search','admin_catalog_metrics','admin_find_product_duplicates') LOOP
  definition:=pg_get_functiondef(r.oid);
  IF position('public.is_platform_admin(auth.uid())' IN definition)=0 THEN RAISE EXCEPTION 'CATALOG_DEPENDENCY_MISMATCH'; END IF;
  IF r.proname='create_product_master' THEN
   EXECUTE replace(definition,'public.is_platform_admin(auth.uid())','public.can_manage_master_catalog(auth.uid())');
  ELSE
   -- Editors see platform master identities only, never tenant-owned products.
   EXECUTE replace(definition,'public.is_platform_admin(auth.uid())','(public.is_platform_admin(auth.uid()) OR (public.is_catalog_editor(auth.uid()) AND p.owner_organization_id IS NULL))');
  END IF;
  n:=n+1;
 END LOOP;
 IF n<>4 THEN RAISE EXCEPTION 'CATALOG_DEPENDENCY_MISMATCH'; END IF;
END $$;

CREATE POLICY "catalog editor master read" ON public.products FOR SELECT TO authenticated
USING (public.is_catalog_editor(auth.uid()) AND owner_organization_id IS NULL);
CREATE POLICY "catalog editor master insert" ON public.products FOR INSERT TO authenticated
WITH CHECK (public.is_catalog_editor(auth.uid()) AND status='draft' AND owner_organization_id IS NULL);
CREATE POLICY "catalog editor master update" ON public.products FOR UPDATE TO authenticated
USING (public.is_catalog_editor(auth.uid()) AND status='draft' AND owner_organization_id IS NULL)
WITH CHECK (public.is_catalog_editor(auth.uid()) AND status='draft' AND owner_organization_id IS NULL);
-- Existing permissive policies must not allow an editor to bypass draft-only rules.
CREATE POLICY "catalog editor draft boundary" ON public.products AS RESTRICTIVE FOR UPDATE TO authenticated
USING (NOT public.is_catalog_editor(auth.uid()) OR (status='draft' AND owner_organization_id IS NULL))
WITH CHECK (NOT public.is_catalog_editor(auth.uid()) OR (status='draft' AND owner_organization_id IS NULL));
CREATE POLICY "catalog editor insert boundary" ON public.products AS RESTRICTIVE FOR INSERT TO authenticated
WITH CHECK (NOT public.is_catalog_editor(auth.uid()) OR (status='draft' AND owner_organization_id IS NULL));

DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['product_variants','product_media','product_content_blocks'] LOOP
  EXECUTE format('CREATE POLICY "catalog editor draft write" ON public.%I FOR ALL TO authenticated USING (public.is_catalog_editor(auth.uid()) AND EXISTS(SELECT 1 FROM public.products p WHERE p.id=product_id AND p.status=''draft'' AND p.owner_organization_id IS NULL)) WITH CHECK (public.is_catalog_editor(auth.uid()) AND EXISTS(SELECT 1 FROM public.products p WHERE p.id=product_id AND p.status=''draft'' AND p.owner_organization_id IS NULL))',t);
  EXECUTE format('CREATE POLICY "catalog editor child boundary" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (NOT public.is_catalog_editor(auth.uid()) OR EXISTS(SELECT 1 FROM public.products p WHERE p.id=product_id AND p.status=''draft'' AND p.owner_organization_id IS NULL)) WITH CHECK (NOT public.is_catalog_editor(auth.uid()) OR EXISTS(SELECT 1 FROM public.products p WHERE p.id=product_id AND p.status=''draft'' AND p.owner_organization_id IS NULL))',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['brands','categories','category_attributes'] LOOP
  EXECUTE format('CREATE POLICY "catalog editor insert" ON public.%I FOR INSERT TO authenticated WITH CHECK (public.is_catalog_editor(auth.uid()))',t);
  EXECUTE format('CREATE POLICY "catalog editor update" ON public.%I FOR UPDATE TO authenticated USING (public.is_catalog_editor(auth.uid())) WITH CHECK (public.is_catalog_editor(auth.uid()))',t);
 END LOOP;
 -- Deny sensitive tables even if an older policy admits organization members.
 FOREACH t IN ARRAY ARRAY['inventory_movements','inventory_locations','inventory_lots','supplier_offers','supplier_offer_variants','pricing_rules','payments','payment_allocations','payment_accounts','receivables','payouts','ledger_entries','orders','order_items','audit_logs'] LOOP
  IF to_regclass('public.'||t) IS NOT NULL THEN
   EXECUTE format('CREATE POLICY "catalog editor sensitive deny" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (NOT public.is_catalog_editor(auth.uid())) WITH CHECK (NOT public.is_catalog_editor(auth.uid()))',t);
  END IF;
 END LOOP;
END $$;
ALTER VIEW public.inventory_balances SET (security_invoker=true);
CREATE POLICY "catalog editor media read" ON storage.objects FOR SELECT TO authenticated
USING (bucket_id='product-media' AND public.is_catalog_editor(auth.uid()) AND EXISTS(
 SELECT 1 FROM public.products p WHERE p.id::text=(storage.foldername(name))[1] AND p.owner_organization_id IS NULL));
CREATE POLICY "catalog editor media insert" ON storage.objects FOR INSERT TO authenticated
WITH CHECK (bucket_id='product-media' AND public.is_catalog_editor(auth.uid()) AND EXISTS(
 SELECT 1 FROM public.products p WHERE p.id::text=(storage.foldername(name))[1] AND p.status='draft' AND p.owner_organization_id IS NULL));

-- Invitation is recorded with the real admin actor. No member exists before password setup.
CREATE OR REPLACE FUNCTION public.prepare_catalog_invitation(_user_id uuid,_email text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE org uuid;
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_platform_admin(auth.uid()) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=_user_id AND lower(email)=lower(btrim(_email))) THEN RAISE EXCEPTION 'INVITATION_INVALID'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('catalog-invite:'||_user_id::text,0));
 SELECT id INTO STRICT org FROM public.organizations WHERE is_platform AND status='active';
 IF EXISTS(SELECT 1 FROM public.organization_members WHERE user_id=_user_id) THEN RAISE EXCEPTION 'MEMBER_ALREADY_EXISTS'; END IF;
 UPDATE public.organization_invitations SET status='revoked' WHERE user_id=_user_id AND role_key='platform_catalog_editor' AND status='sent';
 INSERT INTO public.organization_invitations(organization_id,email,role_key,user_id,status,invited_by)
 VALUES(org,lower(btrim(_email)),'platform_catalog_editor',_user_id,'sent',auth.uid());
END $$;
CREATE OR REPLACE FUNCTION public.accept_catalog_invitation() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE inv public.organization_invitations%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('catalog-invite:'||auth.uid()::text,0));
 IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=auth.uid() AND email_confirmed_at IS NOT NULL AND coalesce(encrypted_password,'')<>'')
 THEN RAISE EXCEPTION 'PASSWORD_SETUP_REQUIRED'; END IF;
 SELECT i.* INTO inv FROM public.organization_invitations i JOIN public.organizations o ON o.id=i.organization_id
 JOIN auth.users u ON u.id=i.user_id AND lower(u.email)=lower(i.email)
 WHERE i.user_id=auth.uid() AND i.role_key='platform_catalog_editor' AND o.is_platform AND o.status='active'
 ORDER BY i.created_at DESC LIMIT 1 FOR UPDATE OF i;
 IF inv.id IS NULL OR inv.status NOT IN ('sent','accepted') THEN RAISE EXCEPTION 'INVITATION_INVALID'; END IF;
 IF EXISTS(SELECT 1 FROM public.organization_members WHERE user_id=auth.uid() AND (organization_id<>inv.organization_id OR role_key<>'platform_catalog_editor' OR status='suspended'))
 THEN RAISE EXCEPTION 'MEMBER_ALREADY_EXISTS'; END IF;
 INSERT INTO public.organization_members(organization_id,user_id,role_key,status)
 VALUES(inv.organization_id,auth.uid(),'platform_catalog_editor','active') ON CONFLICT (organization_id,user_id) DO NOTHING;
 UPDATE public.organization_invitations SET status='accepted' WHERE id=inv.id;
END $$;
REVOKE ALL ON FUNCTION public.prepare_catalog_invitation(uuid,text),public.accept_catalog_invitation() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.prepare_catalog_invitation(uuid,text),public.accept_catalog_invitation() TO authenticated;
