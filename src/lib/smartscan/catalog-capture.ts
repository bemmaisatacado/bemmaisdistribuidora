import { z } from "zod";
const text = (max: number) => z.string().trim().max(max);
export const captureVariant = z
  .object({
    attributes: z
      .record(
        z
          .string()
          .regex(/^[a-z][a-z0-9_]{0,59}$/)
          .refine((v) => !["constructor", "prototype", "__proto__"].includes(v)),
        text(160).min(1),
      )
      .refine((v) => Object.keys(v).length <= 20),
    quantity: z.number().int().min(0).max(1000000).nullable(),
  })
  .strict();
export const capturePayload = z
  .object({
    name: text(180).min(2),
    description: text(8000),
    shortDescription: text(320),
    reference: text(180),
    brandId: z.string().uuid().nullable(),
    categoryId: z.string().uuid().nullable(),
    variants: z.array(captureVariant).min(1).max(40),
  })
  .strict()
  .superRefine((value, ctx) => {
    const keys = value.variants.map((v) =>
      JSON.stringify(Object.entries(v.attributes).sort(([a], [b]) => a.localeCompare(b))),
    );
    if (new Set(keys).size !== keys.length)
      ctx.addIssue({
        code: "custom",
        message: "Combine as quantidades da mesma cor e numeração em uma linha.",
        path: ["variants"],
      });
  });
export type CapturePayload = z.infer<typeof capturePayload>;
export const captureSaveInput = z
  .object({
    idempotencyKey: z.string().uuid(),
    product: capturePayload,
    imageToken: z.string().max(16000).nullable(),
    imageApproved: z.boolean(),
  })
  .strict()
  .refine((v) => !v.imageToken || v.imageApproved, "Confirme a foto encontrada antes de salvar.");
export function captureQuantity(value: string): number | null {
  if (!value.trim()) return null;
  if (!/^\d+$/.test(value.trim()) || Number(value) > 1000000)
    throw Error("Informe uma quantidade inteira, de zero a um milhão, ou pule.");
  return Number(value);
}
export function captureIdentity(
  value: Pick<CapturePayload, "name" | "reference" | "brandId" | "variants">,
) {
  return JSON.stringify([
    value.name.trim().toLowerCase(),
    value.reference.trim().toLowerCase(),
    value.brandId,
    [...new Set(value.variants.map((v) => v.attributes.cor?.toLowerCase()).filter(Boolean))].sort(),
  ]);
}
export const imageCandidate = z.object({
  imageUrl: z.string().url().max(4000),
  sourceUrl: z.string().url().max(4000),
  caption: z.string().max(500),
});
export function captureError(message?: string) {
  const errors: Record<string, string> = {
    CATALOG_CAPTURE_DUPLICATE:
      "Já existe um produto compatível. Confira o catálogo antes de cadastrar novamente.",
    CATALOG_CAPTURE_CONFLICT:
      "Esta tentativa já foi salva com outros dados. Abra um novo cadastro.",
    CATALOG_CAPTURE_FORBIDDEN: "Seu perfil não permite esta operação.",
    CATALOG_CAPTURE_INVALID: "Confira os dados e as quantidades informadas.",
  };
  return (
    errors[message ?? ""] ?? "Não foi possível salvar. Seus dados continuam aqui; tente novamente."
  );
}

export function captureRequested(value: unknown) {
  return value === true || value === 1 || value === "1";
}
