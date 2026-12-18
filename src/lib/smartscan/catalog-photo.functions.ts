import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { attachSupabaseAuth } from "@/integrations/supabase/auth-attacher";
import { catalogPhotoInput, catalogPhotoSuggestion, CATALOG_PHOTO_FEATURE } from "./catalog-photo";
export const suggestCatalogPhoto = createServerFn({ method: "POST" })
  .middleware([attachSupabaseAuth, requireSupabaseAuth])
  .validator((value: unknown) => catalogPhotoInput.parse(value))
  .handler(async ({ data, context }) => {
    let usageId: number | null = null;
    try {
      const rpc = context.supabase as unknown as {
        rpc(name: "reserve_catalog_photo_usage"): PromiseLike<{ data: unknown; error: unknown }>;
      };
      const { validateCatalogPhotoPayload } = await import("./catalog-photo.server");
      validateCatalogPhotoPayload(data);
      const reservation = await rpc.rpc("reserve_catalog_photo_usage");
      if (reservation.error) throw new Error("CATALOG_PHOTO_DENIED");
      const usage = z
        .object({ id: z.number().int().safe(), organizationId: z.string().uuid() })
        .parse(reservation.data);
      usageId = usage.id;
      const { runAiFeature } = await import("@/lib/ai/gateway.server");
      const text = await runAiFeature({
        featureKey: CATALOG_PHOTO_FEATURE,
        organizationId: usage.organizationId,
        userId: context.userId,
        messages: [],
        images: data.images,
        usageId: usage.id,
      });
      return catalogPhotoSuggestion.parse(JSON.parse(text));
    } catch {
      if (usageId !== null) {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        await supabaseAdmin
          .from("ai_usage_logs")
          .update({ status: "error" })
          .eq("id", usageId)
          .eq("user_id", context.userId)
          .eq("feature_key", CATALOG_PHOTO_FEATURE);
      }
      throw new Error(
        "Não foi possível analisar as fotos. Verifique acesso, limite de uso e configuração da IA com o administrador. O cadastro manual continua disponível.",
      );
    }
  });
