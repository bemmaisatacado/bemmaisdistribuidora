import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { attachSupabaseAuth } from "@/integrations/supabase/auth-attacher";
import {
  capturePayload,
  captureSaveInput,
  captureIdentity,
  captureError,
  imageCandidate,
} from "./catalog-capture";
type Rpc = {
  rpc(
    name: string,
    args?: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: { message: string } | null }>;
};
type MediaQuery = {
  eq(field: string, value: string | boolean): MediaQuery;
  maybeSingle(): PromiseLike<{ data: { id: string } | null; error: unknown }>;
};
type MediaClient = {
  from(table: "product_media"): {
    select(fields: "id"): MediaQuery;
    insert(row: {
      product_id: string;
      storage_path: string;
      alt_text: string;
      is_primary: boolean;
      sort_order: number;
    }): PromiseLike<{ error: unknown }>;
  };
};
const result = z.object({
  productId: z.string().uuid(),
  stockQuantity: z.number().int(),
  replayed: z.boolean(),
});
const previewInput = z.object({ product: capturePayload, token: z.string().max(16000) }).strict();
export const searchCaptureImages = createServerFn({ method: "POST" })
  .middleware([attachSupabaseAuth, requireSupabaseAuth])
  .validator((data: unknown) => capturePayload.parse(data))
  .handler(async ({ data, context }) => {
    const rpc = context.supabase as unknown as Rpc;
    const reservation = await rpc.rpc("reserve_catalog_photo_usage");
    if (reservation.error)
      throw Error("Busca indisponível ou limite de análises atingido. Você pode pular a foto.");
    const usage = z
      .object({ id: z.number().int(), organizationId: z.string().uuid() })
      .parse(reservation.data);
    try {
      const brand = data.brandId
        ? await context.supabase.from("brands").select("name").eq("id", data.brandId).maybeSingle()
        : null;
      const query = [
        data.name,
        brand?.data?.name,
        data.reference,
        ...new Set(
          data.variants
            .flatMap((v) => [v.attributes.variacao, v.attributes.conteudo, v.unitCode, v.barcode])
            .filter(Boolean),
        ),
      ]
        .filter(Boolean)
        .join(" ")
        .slice(0, 600);
      const { runAiFeature } = await import("@/lib/ai/gateway.server");
      const { signCatalogImage } = await import("./catalog-image-security.server");
      const text = await runAiFeature({
        featureKey: "catalog_photo_draft",
        organizationId: usage.organizationId,
        userId: context.userId,
        messages: [],
        imageSearch: query,
        usageId: usage.id,
      });
      return z
        .array(imageCandidate)
        .max(4)
        .parse(JSON.parse(text))
        .map((candidate) => ({
          ...candidate,
          token: signCatalogImage({
            ...candidate,
            userId: context.userId,
            identity: captureIdentity(data),
            expires: Date.now() + 60 * 60 * 1000,
          }),
        }));
    } catch {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      await supabaseAdmin
        .from("ai_usage_logs")
        .update({ status: "error" })
        .eq("id", usage.id)
        .eq("user_id", context.userId);
      throw Error(
        "Não encontramos uma foto disponível agora. Você pode tentar novamente ou deixar a imagem pendente.",
      );
    }
  });
export const previewCaptureImage = createServerFn({ method: "POST" })
  .middleware([attachSupabaseAuth, requireSupabaseAuth])
  .validator((data: unknown) => previewInput.parse(data))
  .handler(async ({ data, context }) => {
    const authorized = await (context.supabase as unknown as Rpc).rpc("can_manage_master_catalog", {
      _uid: context.userId,
    });
    if (authorized.error || authorized.data !== true) throw Error("Acesso ao catálogo necessário.");
    try {
      const { verifyCatalogImage, downloadCatalogImage, signCatalogImage } =
        await import("./catalog-image-security.server");
      const signed = verifyCatalogImage(data.token, context.userId, captureIdentity(data.product));
      const image = await downloadCatalogImage(signed.imageUrl);
      return {
        dataUrl: "data:" + image.mime + ";base64," + image.bytes.toString("base64"),
        token: signCatalogImage({ ...signed, sha256: image.hash }),
        sourceUrl: signed.sourceUrl,
      };
    } catch {
      throw Error("Esta imagem não pôde ser carregada com segurança. Escolha outra ou pule.");
    }
  });
export const saveCatalogCapture = createServerFn({ method: "POST" })
  .middleware([attachSupabaseAuth, requireSupabaseAuth])
  .validator((data: unknown) => captureSaveInput.parse(data))
  .handler(async ({ data, context }) => {
    let imageProvenance: {
      sourceUrl: string;
      imageUrl: string;
      confirmedBy: string;
      confirmedAt: string;
    } | null = null;
    let official: { bytes: Buffer; mime: string; hash: string } | null = null;
    if (data.imageToken) {
      try {
        const { verifyCatalogImage, downloadCatalogImage } =
          await import("./catalog-image-security.server");
        const signed = verifyCatalogImage(
          data.imageToken,
          context.userId,
          captureIdentity(data.product),
        );
        imageProvenance = {
          sourceUrl: signed.sourceUrl,
          imageUrl: signed.imageUrl,
          confirmedBy: context.userId,
          confirmedAt: new Date().toISOString(),
        };
        if (!signed.sha256) throw Error("IMAGE_NOT_REVIEWED");
        official = await downloadCatalogImage(signed.imageUrl);
        if (official.hash !== signed.sha256) throw Error("IMAGE_CHANGED");
      } catch {
        throw Error(
          "A foto encontrada mudou ou expirou. Volte e confirme a imagem novamente, ou salve sem foto.",
        );
      }
    }
    const saved = await (context.supabase as unknown as Rpc).rpc("commit_catalog_capture", {
      _key: data.idempotencyKey,
      _payload: data.product,
    });
    if (saved.error) throw Error(captureError(saved.error.message));
    const receipt = result.parse(saved.data);
    let mediaSaved = false;
    let mediaError: string | null = null;
    if (official) {
      // Only verified web-search bytes reach product-media. Reference/camera photos never enter this handler.
      const ext =
        official.mime === "image/jpeg" ? "jpg" : official.mime === "image/png" ? "png" : "webp";
      const path =
        receipt.productId + "/catalog-" + data.idempotencyKey + "-" + official.hash + "." + ext;
      const state = await storeReviewedPhoto(
        context.supabase,
        receipt.productId,
        data.product.name,
        path,
        official,
      );
      mediaSaved = state.saved;
      mediaError = state.error;
    }
    if (mediaSaved && imageProvenance) {
      type ProductMetadata = {
        from(table: "products"): {
          select(fields: "metadata"): {
            eq(
              field: "id",
              id: string,
            ): {
              single(): PromiseLike<{
                data: { metadata: Record<string, unknown> } | null;
                error: unknown;
              }>;
            };
          };
          update(row: { metadata: Record<string, unknown> }): {
            eq(field: "id", id: string): PromiseLike<{ error: unknown }>;
          };
        };
      };
      const products = context.supabase as unknown as ProductMetadata;
      const previous = await products
        .from("products")
        .select("metadata")
        .eq("id", receipt.productId)
        .single();
      const metadata = previous.data?.metadata;
      await products
        .from("products")
        .update({
          metadata: {
            ...(metadata && typeof metadata === "object" && !Array.isArray(metadata)
              ? metadata
              : {}),
            catalog_image_source: imageProvenance,
          },
        })
        .eq("id", receipt.productId);
    }
    return { ...receipt, mediaSaved, imagePending: !mediaSaved, mediaError };
  });

async function storeReviewedPhoto(
  client: unknown,
  productId: string,
  name: string,
  path: string,
  official: { bytes: Buffer; mime: string },
) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { persistCatalogMedia } = await import("./catalog-media-save");
  // Product identity/permission came from the caller-authorized capture RPC above.
  // Only the reviewed, signed web-image bytes can be uploaded by this server boundary.
  const media = client as unknown as MediaClient;
  const state = await persistCatalogMedia(path, {
    upload: async (storagePath) =>
      supabaseAdmin.storage
        .from("product-media")
        .upload(storagePath, official.bytes, { contentType: official.mime, upsert: false }),
    find: async (storagePath) => {
      const found = await media
        .from("product_media")
        .select("id")
        .eq("product_id", productId)
        .eq("storage_path", storagePath)
        .maybeSingle();
      if (found.error) throw Error("MEDIA_READ_FAILED");
      return found.data;
    },
    hasPrimary: async () => {
      const found = await media
        .from("product_media")
        .select("id")
        .eq("product_id", productId)
        .eq("is_primary", true)
        .maybeSingle();
      if (found.error) throw Error("MEDIA_READ_FAILED");
      return found.data !== null;
    },
    insert: async (storagePath, primary) =>
      media.from("product_media").insert({
        product_id: productId,
        storage_path: storagePath,
        alt_text: name,
        is_primary: primary,
        sort_order: 0,
      }),
  });
  return state;
}

export const attachCatalogCaptureImage = createServerFn({ method: "POST" })
  .middleware([attachSupabaseAuth, requireSupabaseAuth])
  .validator((value: unknown) =>
    z
      .object({
        productId: z.string().uuid(),
        product: capturePayload,
        token: z.string().max(16000),
        approved: z.literal(true),
      })
      .strict()
      .parse(value),
  )
  .handler(async ({ data, context }) => {
    const rpc = context.supabase as unknown as Rpc;
    const permission = await rpc.rpc("can_manage_master_catalog", { _uid: context.userId });
    if (permission.error || permission.data !== true) throw Error("Acesso ao catálogo necessário.");
    type ProductReader = {
      from(table: "products"): {
        select(fields: string): {
          eq(
            field: string,
            value: string,
          ): { maybeSingle(): PromiseLike<{ data: unknown; error: unknown }> };
        };
      };
    };
    const response = await (context.supabase as unknown as ProductReader)
      .from("products")
      .select("id,name,reference,brand_id,status,owner_organization_id")
      .eq("id", data.productId)
      .maybeSingle();
    const actual = z
      .object({
        id: z.string().uuid(),
        name: z.string(),
        reference: z.string().nullable(),
        brand_id: z.string().uuid().nullable(),
        status: z.string(),
        owner_organization_id: z.string().uuid().nullable(),
      })
      .safeParse(response.data);
    if (response.error || !actual.success) throw Error("Produto indisponível para este acesso.");
    const admin = await rpc.rpc("is_platform_admin", { _uid: context.userId });
    if (
      actual.data.status === "archived" ||
      (admin.data !== true &&
        (actual.data.status !== "draft" || actual.data.owner_organization_id !== null))
    )
      throw Error("Este produto não permite edição pelo seu perfil.");
    if (
      actual.data.name !== data.product.name ||
      (actual.data.reference ?? "") !== data.product.reference ||
      actual.data.brand_id !== data.product.brandId
    )
      throw Error("O produto foi alterado. Atualize e busque a foto novamente.");
    const { verifyCatalogImage, downloadCatalogImage } =
      await import("./catalog-image-security.server");
    const image = await (async () => {
      try {
        const signed = verifyCatalogImage(
          data.token,
          context.userId,
          captureIdentity(data.product),
        );
        if (!signed.sha256) throw Error("IMAGE_NOT_REVIEWED");
        const downloaded = await downloadCatalogImage(signed.imageUrl);
        if (downloaded.hash !== signed.sha256) throw Error("IMAGE_CHANGED");
        return downloaded;
      } catch {
        throw Error("A foto mudou ou expirou. Busque e confirme novamente.");
      }
    })();
    const ext = image.mime === "image/jpeg" ? "jpg" : image.mime === "image/png" ? "png" : "webp";
    const path = actual.data.id + "/catalog-confirmed-" + image.hash + "." + ext;
    const state = await storeReviewedPhoto(
      context.supabase,
      actual.data.id,
      actual.data.name,
      path,
      image,
    );
    if (!state.saved) throw Error(state.error ?? "Não foi possível salvar a foto.");
    return { saved: true };
  });
