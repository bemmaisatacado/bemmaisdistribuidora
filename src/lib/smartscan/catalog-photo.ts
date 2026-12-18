import { z } from "zod";
export const CATALOG_PHOTO_FEATURE = "catalog_photo_draft";
export const MAX_CATALOG_PHOTO_BYTES = 1_200_000;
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
      .max(2),
  })
  .strict();
const nullableLabel = z.string().trim().max(180).nullable();
export const catalogPhotoSuggestion = z
  .object({
    name: nullableLabel,
    reference: nullableLabel,
    brand: nullableLabel,
    category: nullableLabel,
    description: z.string().trim().max(8000).nullable(),
    shortDescription: z.string().trim().max(320).nullable(),
    attributes: z
      .array(
        z
          .object({
            code: z
              .string()
              .trim()
              .min(1)
              .max(60)
              .regex(/^[a-z][a-z0-9_]*$/),
            value: z.string().trim().min(1).max(160),
          })
          .strict(),
      )
      .max(20),
    notes: z.array(z.string().trim().max(400)).max(10),
  })
  .strict();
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
