import { z } from "zod";
import type { CommercialContract } from "./commercial.ts";
import { previewPurchase, type PurchaseModality, type PurchaseProduct } from "./reseller-cart.ts";

/** Trusted backend facts, never constructed from request body or user_metadata.
 * SQL must independently enforce membership, permissions, capabilities and store scope. */
export type PurchaseAccess = {
  userId: string | null;
  organizationId: string;
  storeId: string;
  activeMember: boolean;
  canReadSupplyPrices: boolean;
  allowedModalities: readonly PurchaseModality[];
};
/** Proposed supplier authorization contract. No persistence or RPC is activated here. */
export type MixedPurchaseGroup = {
  id: string;
  revision: string;
  organizationId: string;
  storeId: string;
  supplierId: string;
  active: boolean;
  supplierAuthorized: boolean;
  offerIds: readonly string[];
  minimum: number;
};
export type PurchaseScope = {
  organizationId: string;
  storeId: string;
  groups: readonly MixedPurchaseGroup[];
};

/** Reuse 15.2 declarations; a proposed group cannot waive an existing commercial floor. */
export function mixedGroupContractError(
  group: MixedPurchaseGroup,
  declarations: readonly { offerId: string; supplierId: string; contract: CommercialContract }[],
) {
  if (
    !group.active ||
    !group.supplierAuthorized ||
    !group.revision ||
    !Number.isSafeInteger(group.minimum) ||
    group.minimum <= 0 ||
    !group.offerIds.length ||
    new Set(group.offerIds).size !== group.offerIds.length
  )
    return "COMMERCIAL_GROUP_CONFIGURATION_REQUIRED";
  for (const offerId of group.offerIds) {
    const matches = declarations.filter((entry) => entry.offerId === offerId);
    if (matches.length !== 1 || matches[0].supplierId !== group.supplierId)
      return "INCOMPATIBLE_COMMERCIAL_GROUP";
    const { contract } = matches[0];
    if (
      contract.modality !== "mixed_wholesale" ||
      contract.specificAllowed !== true ||
      !contract.supplierModalities.includes("mixed_wholesale") ||
      !contract.offerModalities.includes("mixed_wholesale") ||
      contract.freeTextRules.trim()
    )
      return "COMMERCIAL_GROUP_NOT_ALLOWED";
    const floors = [contract.offerMinimum, contract.mixedMinimum, contract.supplierMinimum ?? 1];
    if (
      floors.some(
        (floor) =>
          floor === null || !Number.isSafeInteger(floor) || floor <= 0 || floor > group.minimum,
      )
    )
      return "COMMERCIAL_GROUP_MINIMUM_INVALID";
  }
  return null;
}

export function purchaseAccessError(
  access: PurchaseAccess,
  organizationId: string,
  storeId: string,
) {
  return !access.userId ||
    !access.activeMember ||
    !access.canReadSupplyPrices ||
    !organizationId ||
    !storeId ||
    access.organizationId !== organizationId ||
    access.storeId !== storeId
    ? "UNAUTHORIZED_PURCHASE"
    : null;
}

const querySchema = z
  .object({
    organizationId: z.string().min(1).max(100),
    storeId: z.string().min(1).max(100),
    search: z.string().trim().max(120).default(""),
    page: z.number().int().min(1).max(10000).default(1),
    pageSize: z.number().int().min(1).max(50).default(20),
  })
  .strict();

/** Caller selects scope, but only server-derived access can authorize it. */
export function supplyQueryContract(input: unknown, access: PurchaseAccess) {
  const parsed = querySchema.safeParse(input);
  if (!parsed.success) return { error: "INVALID_PURCHASE_QUERY" } as const;
  const error = purchaseAccessError(access, parsed.data.organizationId, parsed.data.storeId);
  return error ? { error } : { error: null, query: parsed.data };
}

/** Explicit allowlist: no spread of database rows, cost, margin, metadata or buyer PII. */
export function supplyCatalogContract(
  products: readonly PurchaseProduct[],
  access: PurchaseAccess,
) {
  if (purchaseAccessError(access, access.organizationId, access.storeId)) return null;
  return products.map((product) => ({
    productId: product.productId,
    name: product.name,
    variants: product.variants.map((variant) => ({
      variantId: variant.variantId,
      sku: variant.sku,
      attributes: Object.fromEntries(
        Object.entries(variant.attributes).filter(
          ([key, value]) =>
            key.length <= 80 &&
            typeof value === "string" &&
            value.length <= 200 &&
            !/cost|custo|margin|margem|token|secret|authorization|credential|password/i.test(key),
        ),
      ),
    })),
    options: product.options
      .filter(
        (option) =>
          option.storeId === access.storeId && access.allowedModalities.includes(option.modality),
      )
      .map((option) => ({
        listingId: option.listingId,
        offerId: option.offerId,
        supplierId: option.supplierId,
        supplierName: option.supplierName,
        storeId: option.storeId,
        modality: option.modality,
        purchasePrice: option.eligible ? option.purchasePrice : "",
        minimum: option.minimum,
        eligible: option.eligible,
        // Backend must map domain errors, not expose arbitrary supplier notes.
        unavailableReason: option.eligible ? null : "Modalidade indisponível",
        variants: [...option.variants],
        grade:
          option.grade?.map((entry) => ({
            variantId: entry.variantId,
            quantity: entry.quantity,
          })) ?? null,
        mixedGroupId: option.mixedGroupId,
        supplierMinimum: option.supplierMinimum,
        supplierMinimumValue: option.supplierMinimumValue,
      })),
  }));
}

const intentSchema = z
  .object({
    organizationId: z.string().min(1).max(100),
    storeId: z.string().min(1).max(100),
    idempotencyKey: z.string().min(8).max(128),
    items: z
      .array(
        z
          .object({
            listingId: z.string().min(1).max(100),
            variantId: z.string().min(1).max(100),
            quantity: z.number().int().min(1).max(999),
            modality: z.enum(["drop", "mixed_wholesale", "closed_grade"]),
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict();

/** Pure specification for the future transactional backend, NOT a callable checkout.
 * Products and groups must be read/revalidated under SQL locks. Browser DTOs are not authority.
 * The current retail checkout must not use this until supply-price resolution is authorized. */
export function purchaseBillingContract(
  input: unknown,
  access: PurchaseAccess,
  authoritative: { products: readonly PurchaseProduct[]; groups: readonly MixedPurchaseGroup[] },
) {
  const parsed = intentSchema.safeParse(input);
  if (!parsed.success) return { error: "INVALID_PURCHASE_INTENT" } as const;
  const intent = parsed.data;
  const error = purchaseAccessError(access, intent.organizationId, intent.storeId);
  if (error) return { error };
  const products = supplyCatalogContract(authoritative.products, access) ?? [];
  const selections = [];
  for (const item of intent.items) {
    const matches = products.flatMap((product) =>
      product.options
        .filter(
          (option) =>
            option.listingId === item.listingId &&
            option.variants.includes(item.variantId) &&
            product.variants.some((variant) => variant.variantId === item.variantId),
        )
        .map((option) => ({ product, option })),
    );
    if (matches.length !== 1 || matches[0].option.modality !== item.modality)
      return { error: "INCOMPATIBLE_PURCHASE_ITEM" };
    const { product, option } = matches[0];
    selections.push({
      productId: product.productId,
      variantId: item.variantId,
      quantity: item.quantity,
      offerId: option.offerId,
      supplierId: option.supplierId,
      storeId: option.storeId,
      mode: item.modality === "closed_grade" ? ("closed_grade" as const) : ("auto" as const),
    });
  }
  const preview = previewPurchase(products, selections, {
    organizationId: access.organizationId,
    storeId: access.storeId,
    groups: authoritative.groups,
  });
  if (
    preview.some(
      (line, index) =>
        line.block ||
        line.listingId !== intent.items[index].listingId ||
        line.modality !== intent.items[index].modality ||
        line.subtotalCents === null,
    )
  )
    return { error: "PURCHASE_REVALIDATION_REQUIRED" };
  return {
    error: null,
    readyForCheckout: false,
    buyerUserId: access.userId,
    organizationId: access.organizationId,
    idempotencyKey: intent.idempotencyKey,
    lines: preview.map((line) => ({
      listingId: line.listingId,
      variantId: line.selection.variantId,
      quantity: line.selection.quantity,
      modality: line.modality,
      unitPrice: line.unitPrice,
      subtotalCents: line.subtotalCents?.toString(),
    })),
  };
}
