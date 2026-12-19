import { z } from "zod";
import { decimalToCents, centsToDecimal } from "../orders/foundation.ts";
export function catalogDecimal(value: string) {
  const normalized = value.trim().replace(",", ".");
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(normalized))
    throw Error("Informe um valor válido com até duas casas decimais.");
  return centsToDecimal(decimalToCents(normalized));
}
export function productOperationError(message: string) {
  const errors: Record<string, string> = {
    CATALOG_REMOVE_FORBIDDEN: "Seu perfil pode remover apenas produtos do catálogo em rascunho.",
    CATALOG_ADMIN_REQUIRED: "Somente o Super Admin pode realizar esta operação.",
    CATALOG_RESTORE_BLOCKED: "Só é possível restaurar um produto removido por esta operação.",
    CATALOG_OFFER_EXISTS:
      "Já existe uma oferta com outro mínimo. Selecione a oferta existente antes de editar.",
    CATALOG_REASON_REQUIRED: "Informe um motivo com 5 a 500 caracteres.",
    CATALOG_EDIT_CONFLICT: "O produto mudou em outra sessão. Atualize antes de continuar.",
    CATALOG_REMOVE_STATUS_BLOCKED:
      "Este estado não permite esta operação. Revise a situação do produto.",
    CATALOG_REMOVE_REFERENCES:
      "O produto possui oferta, loja ou pedido vinculado. A remoção foi bloqueada para preservar os registros.",
    CATALOG_COMMERCIAL_INVALID: "Confira custo, acréscimo, pedido mínimo e preço de venda.",
    CATALOG_VARIANT_INVALID: "Selecione um SKU ativo deste produto.",
    CATALOG_OFFER_INVALID: "A oferta não está disponível nesta modalidade.",
    CATALOG_SUPPLIER_INVALID: "Selecione uma organização fornecedora ativa.",
    CATALOG_LISTING_INVALID: "A loja/oferta selecionada não corresponde ao produto.",
  };
  return errors[message] ?? "Não foi possível concluir. Confira os dados e atualize a página.";
}
const uuid = z.string().uuid(),
  modality = z.enum(["drop", "mixed_wholesale", "closed_grade"]);
export const productCommercialData = z.object({
  organizations: z.array(z.object({ id: uuid, name: z.string(), platform: z.boolean() })),
  offers: z.array(
    z.object({
      id: uuid,
      organizationId: uuid,
      supplier: z.string(),
      status: z.string(),
      modalities: z.array(modality),
      moq: z.number(),
    }),
  ),
  variants: z.array(
    z.object({ id: uuid, sku: z.string(), attributes: z.record(z.string(), z.unknown()) }),
  ),
  listings: z.array(
    z.object({
      id: uuid,
      name: z.string(),
      offerId: uuid.nullable(),
      modality,
      price: z.string().nullable(),
    }),
  ),
  prices: z.array(
    z.object({
      offerId: uuid,
      variantId: uuid,
      modality,
      cost: z.string(),
      platformAmount: z.string(),
      supplyPrice: z.string(),
      ruleId: uuid.nullable(),
      grossMarginPercent: z.string().nullable(),
      retailMargins: z.array(
        z.object({
          listingId: uuid,
          store: z.string(),
          price: z.string().nullable(),
          marginPercent: z.string().nullable(),
        }),
      ),
    }),
  ),
});
export type CatalogRpc = {
  rpc(
    name: string,
    args?: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: { message: string } | null }>;
};
