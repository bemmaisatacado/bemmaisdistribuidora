import { validCaptureBarcode, validCaptureDate } from "./grocery-capture.ts";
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
    unitCode: z.enum(["unit", "package", "box", "bundle"]).nullable().optional(),
    unitsPerPackage: z.number().int().min(1).max(1000000).nullable().optional(),
    barcode: z
      .string()
      .trim()
      .refine(
        validCaptureBarcode,
        "Código de barras inválido. Confira o EAN/GTIN ou deixe em branco.",
      )
      .nullable()
      .optional(),
    lotCode: text(80).min(1).nullable().optional(),
    expiresAt: z
      .string()
      .refine(validCaptureDate, "Informe uma data de validade válida.")
      .nullable()
      .optional(),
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
    for (const [i, v] of value.variants.entries()) {
      if ((v.quantity ?? 0) > 0 && !v.unitCode)
        ctx.addIssue({
          code: "custom",
          message: "Escolha unidade, pacote, caixa ou fardo antes de contar.",
          path: ["variants", i, "unitCode"],
        });
      if (
        v.unitsPerPackage != null &&
        (!v.unitCode || (v.unitCode === "unit" && v.unitsPerPackage !== 1))
      )
        ctx.addIssue({
          code: "custom",
          message: "Confira o conteúdo da embalagem.",
          path: ["variants", i, "unitsPerPackage"],
        });
    }
    const keys = value.variants.map((v) =>
      JSON.stringify(Object.entries(v.attributes).sort(([a], [b]) => a.localeCompare(b))),
    );
    if (new Set(keys).size !== keys.length)
      ctx.addIssue({
        code: "custom",
        message: "Combine as quantidades da mesma apresentação em uma linha.",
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
    [
      ...new Set(
        value.variants
          .map((v) =>
            JSON.stringify([
              v.attributes.cor?.toLowerCase(),
              v.attributes.variacao?.toLowerCase(),
              v.attributes.conteudo?.toLowerCase(),
              v.attributes.embalagem,
              v.unitCode,
              v.unitsPerPackage,
              v.barcode,
            ]),
          )
          .filter(Boolean),
      ),
    ].sort(),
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
    CATALOG_CAPTURE_CATEGORY_INVALID:
      "Escolha uma categoria de supermercado, sem hortifruti, ou deixe pendente.",
    CATALOG_BARCODE_INVALID: "Confira os dígitos do código de barras ou deixe em branco.",
    CATALOG_BARCODE_CONFLICT:
      "Este código de barras já está cadastrado. Confira o produto existente.",
    CATALOG_PACKAGING_REQUIRED: "Escolha a apresentação antes de informar estoque.",
    CATALOG_EXPIRY_INVALID:
      "Confira a validade: produto vencido não pode entrar como estoque disponível.",
    CATALOG_CAPTURE_INVALID: "Confira os dados e as quantidades informadas.",
  };
  return (
    errors[message ?? ""] ?? "Não foi possível salvar. Seus dados continuam aqui; tente novamente."
  );
}

export function captureRequested(value: unknown) {
  return value === true || value === 1 || value === "1";
}
