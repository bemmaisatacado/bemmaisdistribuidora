import { validCaptureBarcode, validCaptureDate } from "./grocery-capture.ts";
import { z } from "zod";
export const CATALOG_PHOTO_FEATURE = "catalog_photo_draft";
export const MAX_CATALOG_PHOTO_BYTES = 1_200_000;
export const MAX_CATALOG_PHOTOS = 4;
export const MAX_CATALOG_PHOTO_TOTAL_BYTES = 2_400_000;
export function appendCatalogPhotos<T extends { size: number }>(
  current: readonly T[],
  added: readonly T[],
): T[] {
  const all = [...current, ...added];
  if (all.length > MAX_CATALOG_PHOTOS) throw Error("Use até quatro fotos do mesmo produto.");
  if (all.reduce((sum, f) => sum + f.size, 0) > MAX_CATALOG_PHOTO_TOTAL_BYTES)
    throw Error(
      "As fotos ficaram grandes. Remova uma ou fotografe mais perto apenas o trecho necessário.",
    );
  return all;
}
export const catalogPhotoInput = z
  .object({
    images: z
      .array(
        z
          .string()
          .max(1_600_100)
          .regex(/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/),
      )
      .min(1)
      .max(MAX_CATALOG_PHOTOS)
      .refine(
        (images) =>
          images.reduce(
            (sum, image) => sum + ((image.length - image.indexOf(",") - 1) * 3) / 4,
            0,
          ) <= MAX_CATALOG_PHOTO_TOTAL_BYTES,
        "Fotos excedem o limite total.",
      ),
  })
  .strict();
// Structured Outputs must contain validation only; normalize after decoding.
function photoSuggestionSchema(normalize: boolean) {
  const text = () => (normalize ? z.string().trim() : z.string());
  const label = text().max(180).nullable();
  return z
    .object({
      name: label,
      reference: label,
      brand: label,
      barcode: normalize ? label.default(null) : label,
      lotCode: normalize ? label.default(null) : label,
      expiresAt: normalize ? label.default(null) : label,
      category: label,
      description: text().max(8000).nullable(),
      shortDescription: text().max(320).nullable(),
      attributes: z
        .array(
          z
            .object({
              code: text()
                .min(1)
                .max(60)
                .regex(/^[a-z][a-z0-9_]*$/),
              value: text().min(1).max(160),
            })
            .strict(),
        )
        .max(20),
      notes: z.array(text().max(400)).max(10),
    })
    .strict();
}
export const catalogPhotoSuggestion = photoSuggestionSchema(true);
export const catalogPhotoWireSuggestion = photoSuggestionSchema(false);
export type CatalogPhotoSuggestion = z.infer<typeof catalogPhotoSuggestion>;
export function matchingCatalogReference(
  name: string | null,
  items: { id: string; name: string }[],
) {
  if (!name) return "";
  const normalize = (value: string) =>
    value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim()
      .toLocaleLowerCase("pt-BR")
      .replace(/\s+/g, " ");
  const matches = items.filter((item) => normalize(item.name) === normalize(name));
  return matches.length === 1 ? matches[0].id : "";
}
export function suggestedCatalogAttributes(value: CatalogPhotoSuggestion) {
  return Object.fromEntries(
    value.attributes
      .filter((item) => !["__proto__", "constructor", "prototype"].includes(item.code))
      .map((item) => [item.code, item.value]),
  );
}

export function catalogPhotoBytesValid(mime: string, bytes: Uint8Array) {
  if (bytes.length < 16 || bytes.length > MAX_CATALOG_PHOTO_BYTES) return false;
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.slice(start, end));
  return (
    (mime === "image/jpeg" && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) ||
    (mime === "image/png" &&
      [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)) ||
    (mime === "image/webp" && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP")
  );
}

/** Allowlisted diagnostics: never forward provider messages, keys or response bodies. */
export function catalogPhotoFailure(error: unknown) {
  const record =
    typeof error === "object" && error !== null ? (error as Record<string, unknown>) : {};
  const status = record.status,
    code = record.code;
  if (code === "insufficient_quota")
    return "IA indisponível: verifique os créditos da API OpenAI (AI_QUOTA).";
  if (status === 401)
    return "A chave da OpenAI não foi aceita (AI_CREDENTIALS). Avise o administrador.";
  if (status === 404 || code === "model_not_found")
    return "O modelo configurado não está disponível para esta conta (AI_MODEL). Avise o administrador.";
  if (status === 403)
    return "A conta OpenAI não autorizou esta operação (AI_ACCESS). Avise o administrador.";
  if (status === 429)
    return "Limite temporário da OpenAI atingido (AI_RATE_LIMIT). Tente novamente mais tarde.";
  if (status === 400)
    return "A OpenAI recusou o formato da solicitação (AI_REQUEST). Avise o administrador.";
  return "Não foi possível analisar as fotos (AI_UNAVAILABLE). Verifique acesso, limite de uso e configuração com o administrador. O cadastro manual continua disponível.";
}

export function normalizePhotoIdentifiers(value: CatalogPhotoSuggestion): CatalogPhotoSuggestion {
  const barcode = value.barcode?.replace(/[\s-]/g, "") ?? null;
  const validBarcode = barcode && validCaptureBarcode(barcode) ? barcode : null;
  const expiresAt = value.expiresAt && validCaptureDate(value.expiresAt) ? value.expiresAt : null;
  return {
    ...value,
    barcode: validBarcode,
    lotCode:
      value.lotCode?.trim() && value.lotCode.trim().length <= 80 ? value.lotCode.trim() : null,
    expiresAt,
    notes: [
      ...value.notes,
      ...(value.barcode && !validBarcode
        ? ["Código de barras não validado. Confira os números ou fotografe novamente."]
        : []),
      ...(value.expiresAt && !expiresAt
        ? ["Validade não confirmada. Confira a data na embalagem."]
        : []),
    ].slice(0, 10),
  };
}
