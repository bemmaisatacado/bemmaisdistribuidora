import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { attachSupabaseAuth } from "@/integrations/supabase/auth-attacher";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { analyzeSmartScanImages, SmartScanAiError } from "./openai.server";
import { smartScanAnalysisSchema, smartScanCommitSchema } from "./schema";

type RpcError = { message: string } | null;
// Generated DB types predate product_media. Keep this boundary limited to its real DTO.
type MediaLookup = {
  eq(column: "product_id" | "storage_path", value: string): MediaLookup;
  maybeSingle(): PromiseLike<{ data: { id: string } | null; error: unknown }>;
};
type ProductMediaClient = {
  from(table: "product_media"): {
    select(columns: "id"): MediaLookup;
    insert(row: {
      product_id: string;
      storage_path: string;
      alt_text: string;
      sort_order: number;
      is_primary: boolean;
    }): PromiseLike<{ error: unknown }>;
  };
};
type RpcClient = {
  rpc(name: string, args?: Record<string, unknown>): Promise<{ data: unknown; error: RpcError }>;
};

const analysisInput = z.object({ sessionId: z.string().uuid() });
const commitInput = smartScanCommitSchema;

function callerRpc(value: unknown) {
  return value as RpcClient;
}

function safeError(error: unknown) {
  if (error instanceof SmartScanAiError) return error.message;
  return "A análise não foi concluída. Você pode continuar o cadastro manualmente.";
}

function parsePreparedImages(data: unknown) {
  return z
    .array(
      z.object({
        organization_id: z.string().uuid(),
        storage_path: z.string().min(1),
        original_filename: z.string().min(1),
        mime_type: z.string(),
        position: z.number().int(),
      }),
    )
    .min(1)
    .max(8)
    .parse(data);
}

async function assertSmartScanEnabled() {
  const [{ data: feature, error: featureError }, { data: provider, error: providerError }] =
    await Promise.all([
      supabaseAdmin
        .from("ai_features")
        .select("enabled,provider_key")
        .eq("key", "smartscan_catalog")
        .maybeSingle(),
      supabaseAdmin.from("ai_providers").select("enabled").eq("key", "openai").maybeSingle(),
    ]);
  if (
    featureError ||
    providerError ||
    !feature?.enabled ||
    feature.provider_key !== "openai" ||
    !provider?.enabled
  ) {
    throw new Error("SmartScan está desativado pela administração da plataforma.");
  }
}

async function estimatedCost(inputTokens: number | null, outputTokens: number | null) {
  const { data } = await supabaseAdmin
    .from("platform_settings")
    .select("value")
    .eq("key", "smartscan")
    .maybeSingle();
  const value = data?.value;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const inputRate =
    typeof record.estimated_input_cost_per_million === "number"
      ? record.estimated_input_cost_per_million
      : null;
  const outputRate =
    typeof record.estimated_output_cost_per_million === "number"
      ? record.estimated_output_cost_per_million
      : null;
  if (inputRate === null || outputRate === null || inputTokens === null || outputTokens === null)
    return null;
  return (inputTokens * inputRate + outputTokens * outputRate) / 1_000_000;
}

function productMediaPath(productId: string, imageId: string, originalFilename: string) {
  const extension = originalFilename.toLowerCase().split(".").pop();
  const safeExtension = extension === "jpeg" ? "jpg" : extension;
  if (!safeExtension || !["jpg", "png", "webp"].includes(safeExtension))
    throw new Error("Formato de mídia inválido.");
  return `${productId}/${imageId}.${safeExtension}`;
}

async function copyCommittedMedia(rpc: RpcClient, sessionId: string) {
  const { data, error } = await rpc.rpc("smartscan_committed_images", { _session_id: sessionId });
  if (error) return;
  const images = z
    .array(
      z.object({
        product_id: z.string().uuid(),
        image_id: z.string().uuid(),
        storage_path: z.string().min(1),
        original_filename: z.string().min(1),
        position: z.number().int(),
      }),
    )
    .parse(data);
  for (const image of images) {
    const path = productMediaPath(image.product_id, image.image_id, image.original_filename);
    const { data: existing } = await (supabaseAdmin as unknown as ProductMediaClient)
      .from("product_media")
      .select("id")
      .eq("product_id", image.product_id)
      .eq("storage_path", path)
      .maybeSingle();
    if (existing) continue;
    const { data: source, error: downloadError } = await supabaseAdmin.storage
      .from("smartscan-media")
      .download(image.storage_path);
    if (downloadError || !source) continue; // source remains preserved; a later retry may copy it.
    const { error: uploadError } = await supabaseAdmin.storage
      .from("product-media")
      .upload(path, source, { upsert: false, contentType: source.type || undefined });
    if (uploadError && !/already exists/i.test(uploadError.message)) continue;
    await (supabaseAdmin as unknown as ProductMediaClient).from("product_media").insert({
      product_id: image.product_id,
      storage_path: path,
      alt_text: image.original_filename,
      sort_order: image.position,
      is_primary: image.position === 0,
    });
  }
}

/**
 * Trusted backend boundary for vision. The browser supplies only a session id;
 * authorization, image access and OpenAI credentials remain server-side.
 */
export const analyzeSmartScan = createServerFn({ method: "POST" })
  .middleware([attachSupabaseAuth, requireSupabaseAuth])
  .inputValidator((data: unknown) => analysisInput.parse(data))
  .handler(async ({ data, context }) => {
    await assertSmartScanEnabled();
    const rpc = callerRpc(context.supabase);
    const { data: prepared, error: prepareError } = await rpc.rpc("smartscan_prepare_analysis", {
      _session_id: data.sessionId,
    });
    if (prepareError) throw new Error(prepareError.message);
    const images = parsePreparedImages(prepared);
    const startedAt = Date.now();

    try {
      const signed = await Promise.all(
        images.map(async (image) => {
          const { data: signedUrl, error } = await supabaseAdmin.storage
            .from("smartscan-media")
            .createSignedUrl(image.storage_path, 300);
          if (error || !signedUrl?.signedUrl)
            throw new SmartScanAiError("Não foi possível acessar uma das imagens enviadas.");
          return { signedUrl: signedUrl.signedUrl, label: image.original_filename };
        }),
      );
      const result = await analyzeSmartScanImages(signed);
      const checked = smartScanAnalysisSchema.parse(result.analysis);
      const organizationId = images[0]?.organization_id;
      const { error: saveError } = await rpc.rpc("smartscan_store_analysis", {
        _session_id: data.sessionId,
        _analysis: checked,
        _model: result.usage.model,
      });
      if (saveError) throw new Error(saveError.message);
      await supabaseAdmin.from("ai_usage_logs").insert({
        organization_id: organizationId ?? null,
        user_id: context.userId,
        feature_key: "smartscan_catalog",
        provider_key: "openai",
        model: result.usage.model,
        input_tokens: result.usage.inputTokens,
        output_tokens: result.usage.outputTokens,
        estimated_cost: await estimatedCost(result.usage.inputTokens, result.usage.outputTokens),
        latency_ms: result.usage.latencyMs,
        status: "ok",
      });
      return { analysis: checked, model: result.usage.model };
    } catch (error) {
      await rpc.rpc("smartscan_fail_analysis", {
        _session_id: data.sessionId,
        _safe_error: safeError(error),
      });
      await supabaseAdmin.from("ai_usage_logs").insert({
        organization_id: images[0]?.organization_id ?? null,
        user_id: context.userId,
        feature_key: "smartscan_catalog",
        provider_key: "openai",
        model: process.env["OPENAI_VISION_MODEL"]?.trim() || null,
        input_tokens: null,
        output_tokens: null,
        estimated_cost: null,
        latency_ms: Date.now() - startedAt,
        status: "error",
      });
      throw new Error(safeError(error));
    }
  });

/** Commits the reviewed Product Master and its first ledger movement atomically. */
export const commitSmartScan = createServerFn({ method: "POST" })
  .middleware([attachSupabaseAuth, requireSupabaseAuth])
  .inputValidator((data: unknown) => commitInput.parse(data))
  .handler(async ({ data, context }) => {
    const rpc = callerRpc(context.supabase);
    const payload = {
      name: data.name,
      description: data.description,
      short_description: data.shortDescription,
      gtin: data.gtin,
      category_id: data.categoryId,
      brand_id: data.brandId,
      attributes: data.attributes,
      keywords: [],
      quantity: data.quantity,
      package_unit: data.packageUnit,
      units_per_package: data.unitsPerPackage,
      lot_code: data.lotCode,
      expires_at: data.expiresAt,
      manufactured_at: data.manufacturedAt,
      location_code: data.locationCode,
      unit_cost: data.unitCost,
      suggested_retail_price: data.suggestedRetailPrice,
    };
    const { data: committed, error } = await rpc.rpc("smartscan_commit_catalog", {
      _session_id: data.sessionId,
      _payload: payload,
    });
    if (error) throw new Error(error.message);
    const row = z
      .array(
        z.object({
          product_id: z.string().uuid(),
          variant_id: z.string().uuid(),
          already_committed: z.boolean(),
        }),
      )
      .length(1)
      .parse(committed)[0];
    if (!row) throw new Error("O produto não pôde ser confirmado.");
    await copyCommittedMedia(rpc, data.sessionId);
    return row;
  });
