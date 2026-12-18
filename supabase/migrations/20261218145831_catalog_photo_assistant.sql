-- Catalog suggestions only. No SmartScan stock/session migration is required.
INSERT INTO public.ai_features(key,name,description,provider_key,enabled,monthly_quota_per_org)
VALUES('catalog_photo_draft','SmartScan · Somente catálogo','Sugestões por foto revisadas antes do cadastro em rascunho','openai',true,500)
ON CONFLICT(key) DO NOTHING;
-- Existing feature toggles remain unchanged. Other AI features stay under their own controls.
UPDATE public.ai_providers SET enabled=true WHERE key='openai';
CREATE OR REPLACE FUNCTION public.reserve_catalog_photo_usage() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE org uuid; usage_id bigint; quota integer;
BEGIN
 IF auth.uid() IS NULL OR NOT public.can_manage_master_catalog(auth.uid()) THEN RAISE EXCEPTION 'CATALOG_PHOTO_FORBIDDEN'; END IF;
 SELECT id INTO STRICT org FROM public.organizations WHERE is_platform AND status='active';
 SELECT monthly_quota_per_org INTO quota FROM public.ai_features WHERE key='catalog_photo_draft' AND enabled AND provider_key='openai';
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.ai_providers WHERE key='openai' AND enabled) THEN RAISE EXCEPTION 'CATALOG_PHOTO_DISABLED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('catalog-photo:'||org::text,0));
 IF (SELECT count(*) FROM public.ai_usage_logs WHERE organization_id=org AND feature_key='catalog_photo_draft' AND created_at>=date_trunc('month',now())) >= coalesce(quota,500)
 OR (SELECT count(*) FROM public.ai_usage_logs WHERE organization_id=org AND feature_key='catalog_photo_draft' AND created_at>=now()-interval '1 minute')>=12 THEN RAISE EXCEPTION 'CATALOG_PHOTO_LIMIT'; END IF;
 INSERT INTO public.ai_usage_logs(organization_id,user_id,feature_key,provider_key,status) VALUES(org,auth.uid(),'catalog_photo_draft','openai','started') RETURNING id INTO usage_id;
 RETURN jsonb_build_object('id',usage_id,'organizationId',org);
END $$;
REVOKE ALL ON FUNCTION public.reserve_catalog_photo_usage() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.reserve_catalog_photo_usage() TO authenticated;
