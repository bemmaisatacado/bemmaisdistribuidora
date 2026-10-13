import { z } from "zod";
import {
  supplyCatalogContract,
  purchaseAccessError,
  type PurchaseAccess,
  type MixedPurchaseGroup,
} from "./purchase-contract.ts";
import type { PurchaseProduct } from "./reseller-cart.ts";

const id = z.string().uuid();
const money = z.string().regex(/^(0|[1-9]\d{0,9})(\.\d{1,2})?$/);
const modality = z.enum(["drop", "mixed_wholesale", "closed_grade"]);
const groupSchema = z
  .object({
    id: z.string().min(1).max(64),
    revision: id,
    offerIds: z.array(id).min(1).max(100),
    minimum: z.number().int().positive(),
  })
  .strict();
const option = z
  .object({
    listingId: id,
    offerId: id,
    supplierId: id,
    supplierName: z.string().max(200),
    storeId: id,
    modality,
    purchasePrice: money,
    minimum: z.number().int().positive(),
    eligible: z.literal(true),
    supplierMinimum: z.number().int().positive().nullable(),
    supplierMinimumValue: money.nullable(),
    group: groupSchema.nullable(),
    grade: z
      .array(z.object({ variant_id: id, qty: z.number().int().positive() }).strict())
      .nullable(),
    variantId: id,
  })
  .strict();
const unavailable = z
  .object({
    listingId: id,
    modality,
    variantId: id,
    eligible: z.literal(false),
    unavailableReason: z.literal("Modalidade indisponível"),
  })
  .strict();
const catalogSchema = z
  .object({
    organizationId: id,
    storeId: id,
    page: z.number().int().positive(),
    pageSize: z.number().int().min(1).max(50),
    total: z.number().int().nonnegative(),
    products: z
      .array(
        z
          .object({
            productId: id,
            name: z.string().max(200),
            variants: z.array(
              z
                .object({
                  variantId: id,
                  sku: z.string().max(200),
                  attributes: z.record(z.string()),
                })
                .strict(),
            ),
            options: z.array(z.union([option, unavailable])),
          })
          .strict(),
      )
      .max(50),
  })
  .strict();

/** Pure response boundary for a future authenticated RPC caller. No public route/cache.
 * Strict schemas reject accidentally added private financial fields, including nested fields. */
export function parsePurchaseCatalog(input: unknown, access: PurchaseAccess) {
  const parsed = catalogSchema.safeParse(input);
  if (!parsed.success) return { error: "INVALID_PURCHASE_CATALOG" } as const;
  const data = parsed.data;
  if (purchaseAccessError(access, data.organizationId, data.storeId))
    return { error: "UNAUTHORIZED_PURCHASE" } as const;
  const groups = new Map<string, MixedPurchaseGroup>();
  const products: PurchaseProduct[] = [];
  const unavailableOptions = [];
  for (const product of data.products) {
    const options = [];
    for (const row of product.options) {
      if (!row.eligible) {
        unavailableOptions.push(row);
        continue;
      }
      if (
        row.storeId !== access.storeId ||
        !access.allowedModalities.includes(row.modality) ||
        !product.variants.some((variant) => variant.variantId === row.variantId)
      )
        return { error: "INVALID_PURCHASE_CATALOG" } as const;
      // Keys are supplier-scoped, preventing equal labels across suppliers becoming one group.
      const groupId = row.group ? `${row.supplierId}:${row.group.id}` : undefined;
      if (row.group && groupId) {
        if (
          !row.group.offerIds.includes(row.offerId) ||
          new Set(row.group.offerIds).size !== row.group.offerIds.length
        )
          return { error: "INVALID_PURCHASE_CATALOG" } as const;
        const declaration: MixedPurchaseGroup = {
          id: groupId,
          revision: row.group.revision,
          organizationId: data.organizationId,
          storeId: data.storeId,
          supplierId: row.supplierId,
          active: true,
          supplierAuthorized: true,
          offerIds: row.group.offerIds,
          minimum: row.group.minimum,
        };
        if (
          groups.has(groupId) &&
          JSON.stringify(groups.get(groupId)) !== JSON.stringify(declaration)
        )
          return { error: "INVALID_PURCHASE_CATALOG" } as const;
        groups.set(groupId, declaration);
      }
      options.push({
        listingId: row.listingId,
        offerId: row.offerId,
        supplierId: row.supplierId,
        supplierName: row.supplierName,
        storeId: row.storeId,
        modality: row.modality,
        purchasePrice: row.purchasePrice,
        minimum: row.minimum,
        eligible: true,
        unavailableReason: null,
        variants: [row.variantId],
        grade:
          row.grade?.map((entry) => ({ variantId: entry.variant_id, quantity: entry.qty })) ?? null,
        mixedGroupId: groupId,
        supplierMinimum: row.supplierMinimum,
        supplierMinimumValue: row.supplierMinimumValue,
      });
    }
    products.push({
      productId: product.productId,
      name: product.name,
      variants: product.variants,
      options,
    });
  }
  return {
    error: null,
    products: supplyCatalogContract(products, access) ?? [],
    scope: {
      organizationId: data.organizationId,
      storeId: data.storeId,
      groups: [...groups.values()],
    },
    unavailableOptions,
    total: data.total,
    page: data.page,
    pageSize: data.pageSize,
  };
}
