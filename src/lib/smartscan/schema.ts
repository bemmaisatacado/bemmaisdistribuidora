import { z } from "zod";

/** Provenance is persisted with every field returned by the model. */
export const smartScanSourceSchema = z.enum([
  "image",
  "ai_suggestion",
  "employee",
  "internal_catalog",
]);

const nullableText = z.string().trim().max(4_000).nullable();
const nullableShortText = z.string().trim().max(240).nullable();
const nullableNumber = z.number().finite().nonnegative().nullable();

export const smartScanFieldSchema = <T extends z.ZodTypeAny>(value: T) =>
  z.object({ value: value.nullable(), source: smartScanSourceSchema }).strict();

export const smartScanAnalysisSchema = z
  .object({
    commercial_name: smartScanFieldSchema(nullableShortText),
    brand: smartScanFieldSchema(nullableShortText),
    manufacturer: smartScanFieldSchema(nullableShortText),
    department: smartScanFieldSchema(nullableShortText),
    category: smartScanFieldSchema(nullableShortText),
    subcategory: smartScanFieldSchema(nullableShortText),
    short_description: smartScanFieldSchema(nullableShortText),
    full_description: smartScanFieldSchema(nullableText),
    net_weight: smartScanFieldSchema(nullableNumber),
    net_volume: smartScanFieldSchema(nullableNumber),
    measurement_unit: smartScanFieldSchema(z.enum(["g", "kg", "ml", "l", "unit"]).nullable()),
    package_type: smartScanFieldSchema(nullableShortText),
    variant: smartScanFieldSchema(nullableShortText),
    gtin: smartScanFieldSchema(
      z
        .string()
        .regex(/^\d{8,14}$/)
        .nullable(),
    ),
    packaging_information: smartScanFieldSchema(nullableText),
    keywords: smartScanFieldSchema(z.array(z.string().trim().min(1).max(80)).max(20)),
    seo_title: smartScanFieldSchema(nullableShortText),
    seo_description: smartScanFieldSchema(nullableShortText),
    observed_text: z.array(z.string().trim().min(1).max(300)).max(60),
    confidence_notes: z.array(z.string().trim().min(1).max(300)).max(20),
  })
  .strict();

export type SmartScanAnalysis = z.infer<typeof smartScanAnalysisSchema>;

export const smartScanCommitSchema = z
  .object({
    sessionId: z.string().uuid(),
    name: z.string().trim().min(2).max(180),
    description: z.string().trim().max(8_000).nullable(),
    shortDescription: z.string().trim().max(320).nullable(),
    gtin: z
      .string()
      .trim()
      .regex(/^\d{8,14}$/)
      .nullable(),
    categoryId: z.string().uuid().nullable(),
    brandId: z.string().uuid().nullable(),
    attributes: z.record(z.string().trim().min(1).max(60), z.string().trim().min(1).max(160)),
    quantity: z.number().int().positive().max(9_999_999).nullable(),
    packageUnit: z.enum(["unit", "box", "package", "bundle"]),
    unitsPerPackage: z.number().int().positive().max(1_000_000),
    lotCode: z.string().trim().max(120).nullable(),
    expiresAt: z.string().date().nullable(),
    manufacturedAt: z.string().date().nullable(),
    locationCode: z.string().trim().max(80).nullable(),
    unitCost: z.number().finite().nonnegative().max(99_999_999).nullable(),
    suggestedRetailPrice: z.number().finite().nonnegative().max(99_999_999).nullable(),
  })
  .strict();

export type SmartScanCommit = z.infer<typeof smartScanCommitSchema>;

export const SMARTSCAN_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const SMARTSCAN_MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const SMARTSCAN_MAX_IMAGES = 8;

export function validateSmartScanImage(file: Pick<File, "name" | "type" | "size">) {
  const extension = file.name.toLowerCase().split(".").pop();
  const allowedExtension =
    extension === "jpg" || extension === "jpeg" || extension === "png" || extension === "webp";
  if (!(SMARTSCAN_IMAGE_TYPES as readonly string[]).includes(file.type) || !allowedExtension) {
    return "Envie imagens JPG, PNG ou WebP.";
  }
  if (file.size <= 0 || file.size > SMARTSCAN_MAX_IMAGE_BYTES) {
    return "Cada imagem deve ter no máximo 10 MB.";
  }
  return null;
}

export function normalizeGtin(value: string | null | undefined) {
  if (value && /[^\d\s-]/.test(value)) return null;
  const normalized = value?.replace(/\D/g, "") ?? "";
  return normalized || null;
}

export function smartScanStoragePath(organizationId: string, sessionId: string, filename: string) {
  const extension = filename.toLowerCase().split(".").pop();
  const safeExtension = extension === "jpeg" ? "jpg" : extension;
  if (!safeExtension || !["jpg", "png", "webp"].includes(safeExtension))
    throw new Error("Formato de imagem inválido.");
  return `${organizationId}/${sessionId}/${crypto.randomUUID()}.${safeExtension}`;
}
