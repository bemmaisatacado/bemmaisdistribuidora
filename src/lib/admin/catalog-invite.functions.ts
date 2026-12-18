import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { attachSupabaseAuth } from "@/integrations/supabase/auth-attacher";
import { catalogActivationLink, CATALOG_ROLE } from "./catalog-access";

type InvitationRpc = {
  rpc(
    name: "prepare_catalog_invitation",
    args: { _user_id: string; _email: string },
  ): PromiseLike<{ error: unknown }>;
};

/** Auth admin generates a link, NEVER sends mail or chooses the invitee's password. */
export const generateCatalogInvitation = createServerFn({ method: "POST" })
  .middleware([attachSupabaseAuth, requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({ email: z.string().trim().toLowerCase().email().max(160) })
      .strict()
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const permission = await context.supabase.rpc("is_platform_admin", { _uid: context.userId });
    if (permission.error || permission.data !== true)
      throw new Error("Somente Super Admin pode gerar este convite.");
    const role = await context.supabase
      .from("roles")
      .select("key")
      .eq("key", CATALOG_ROLE)
      .maybeSingle();
    if (role.error || !role.data)
      throw new Error("Perfil de catálogo ainda não instalado. Nenhum convite foi gerado.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const existing = await supabaseAdmin.rpc("find_user_id_by_email", { _email: data.email });
    if (existing.error) throw new Error("Não foi possível verificar a conta.");
    if (existing.data)
      throw new Error(
        "Este e-mail já possui conta. Revise o vínculo existente antes de convidar novamente.",
      );
    const generated = await supabaseAdmin.auth.admin.generateLink({
      type: "invite",
      email: data.email,
    });
    if (generated.error || !generated.data.user || !generated.data.properties?.hashed_token)
      throw new Error("Não foi possível gerar a ativação. Nenhum e-mail foi enviado.");
    const prepared = await (context.supabase as unknown as InvitationRpc).rpc(
      "prepare_catalog_invitation",
      {
        _user_id: generated.data.user.id,
        _email: data.email,
      },
    );
    // Auth and SQL cannot share a transaction. An orphan Auth account gets NO membership.
    if (prepared.error)
      throw new Error(
        "Não foi possível vincular o convite. A conta permanece sem acesso; peça revisão ao administrador.",
      );
    return { url: catalogActivationLink(generated.data.properties.hashed_token) };
  });
