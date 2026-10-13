import type { CartItem } from "../storefront.ts";
import type { PurchaseScope } from "./purchase-contract.ts";

export type PurchaseModality = "drop" | "mixed_wholesale" | "closed_grade";
/** DTO from an authorized backend only; excludes supplier cost and platform margin. */
export type PurchaseOption = {
  listingId: string;
  offerId: string;
  supplierId: string;
  supplierName: string;
  storeId: string;
  modality: PurchaseModality;
  purchasePrice: string;
  minimum: number;
  eligible: boolean;
  unavailableReason: string | null;
  grade: { variantId: string; quantity: number }[] | null;
  variants: string[];
  mixedGroupId?: string;
  supplierMinimum?: number | null;
  supplierMinimumValue?: string | null;
};
export type PurchaseProduct = {
  productId: string;
  name: string;
  variants: { variantId: string; sku: string; attributes: Record<string, string> }[];
  options: PurchaseOption[];
};
export type PurchaseSelection = Pick<CartItem, "variantId" | "quantity"> & {
  productId: string;
  offerId: string;
  supplierId: string;
  storeId: string;
  mode: "auto" | "closed_grade";
};
export type PurchasePreview = {
  selection: PurchaseSelection;
  listingId: string | null;
  modality: PurchaseModality | null;
  unitPrice: string | null;
  subtotalCents: bigint | null;
  groupQuantity: number;
  minimum: number | null;
  remaining: number | null;
  block: string | null;
};
export const purchaseLabels: Record<PurchaseModality, string> = {
  drop: "Drop / unidade",
  mixed_wholesale: "Atacado Variado / par",
  closed_grade: "Grade Fechada / par",
};
const positive = (value: number) => Number.isSafeInteger(value) && value > 0;
function cents(value: string, allowZero = false): bigint | null {
  if (!/^(0|[1-9]\d{0,9})(\.\d{1,2})?$/.test(value)) return null;
  const [integer, decimal = ""] = value.split(".");
  const result = BigInt(integer) * 100n + BigInt(decimal.padEnd(2, "0"));
  return result > 0n || (allowZero && result === 0n) ? result : null;
}
const groupKey = (line: PurchaseSelection) =>
  JSON.stringify([line.storeId, line.supplierId, line.offerId, line.mode]);
const compatible = (option: PurchaseOption, line: PurchaseSelection) =>
  option.storeId === line.storeId &&
  option.supplierId === line.supplierId &&
  option.offerId === line.offerId &&
  option.variants.includes(line.variantId);
const usable = (option: PurchaseOption) =>
  option.eligible && positive(option.minimum) && cents(option.purchasePrice) !== null;

export function purchasePriceRows(product: PurchaseProduct) {
  return product.options.map((option) => ({
    listingId: option.listingId,
    variantIds: [...option.variants],
    skus: product.variants
      .filter((variant) => option.variants.includes(variant.variantId))
      .map((variant) => variant.sku)
      .join(" / "),
    label: purchaseLabels[option.modality],
    supplier: option.supplierName,
    price: usable(option) ? option.purchasePrice : null,
    minimum: option.minimum,
    available: usable(option),
    reason: option.unavailableReason ?? (usable(option) ? null : "Modalidade indisponível"),
  }));
}

/** Preview only: selections are quantity/identity intentions, never financial authority. */
export function previewPurchase(
  products: readonly PurchaseProduct[],
  selections: readonly PurchaseSelection[],
  scope?: PurchaseScope,
): PurchasePreview[] {
  // A group label from a selection is never accepted. Membership comes from the
  // authorized catalog and supplier declaration, scoped to the buying organization.
  const authorizedGroup = (line: PurchaseSelection) => {
    const options =
      products
        .find((p) => p.productId === line.productId)
        ?.options.filter(
          (option) =>
            compatible(option, line) && usable(option) && option.modality === "mixed_wholesale",
        ) ?? [];
    if (line.mode !== "auto" || options.length !== 1 || !options[0].mixedGroupId || !scope)
      return null;
    const groups = scope.groups.filter(
      (group) =>
        group.id === options[0].mixedGroupId &&
        group.organizationId === scope.organizationId &&
        group.storeId === scope.storeId &&
        group.storeId === line.storeId &&
        group.supplierId === line.supplierId &&
        group.active &&
        group.supplierAuthorized &&
        group.revision.length > 0 &&
        positive(group.minimum) &&
        group.offerIds.includes(line.offerId) &&
        new Set(group.offerIds).size === group.offerIds.length,
    );
    return groups.length === 1 ? groups[0] : null;
  };
  const key = (line: PurchaseSelection) => {
    const group = authorizedGroup(line);
    return group
      ? JSON.stringify([
          "authorized",
          group.organizationId,
          group.storeId,
          group.supplierId,
          group.id,
          group.revision,
        ])
      : groupKey(line);
  };
  const allowedMixed = (option: PurchaseOption, line: PurchaseSelection) =>
    !option.mixedGroupId || authorizedGroup(line) !== null;
  const result = selections.map((selection) => {
    const product = products.find((candidate) => candidate.productId === selection.productId);
    const options =
      product?.options.filter((option) => compatible(option, selection) && usable(option)) ?? [];
    const grouped = selections.filter((line) => key(line) === key(selection));
    const invalid = grouped.some(
      (line) =>
        !positive(line.quantity) ||
        !products.some(
          (p) =>
            p.productId === line.productId &&
            p.variants.some((v) => v.variantId === line.variantId),
        ),
    );
    let groupQuantity = grouped.reduce((sum, line) => sum + line.quantity, 0);
    let block: string | null =
      invalid || !Number.isSafeInteger(groupQuantity) ? "INVALID_SELECTION" : null;
    let chosen: PurchaseOption | undefined;
    let minimum: number | null = null;
    if (!product?.variants.some((variant) => variant.variantId === selection.variantId))
      block = "INVALID_VARIANT";
    if (selection.mode === "closed_grade") {
      const grades = options.filter((option) => option.modality === "closed_grade");
      if (grades.length !== 1 || !grades[0].grade?.length) block = "GRADE_CONFIGURATION_REQUIRED";
      else {
        chosen = grades[0];
        minimum = chosen.minimum;
        const grade = chosen.grade ?? [];
        const requested = new Map<string, number>();
        for (const line of grouped)
          requested.set(line.variantId, (requested.get(line.variantId) ?? 0) + line.quantity);
        const multiples = grade.map(
          (entry) => (requested.get(entry.variantId) ?? 0) / entry.quantity,
        );
        if (
          grade.some((entry) => !positive(entry.quantity)) ||
          new Set(grade.map((entry) => entry.variantId)).size !== grade.length ||
          requested.size !== grade.length ||
          !positive(multiples[0]) ||
          multiples.some((value) => value !== multiples[0])
        )
          block = "GRADE_COMPOSITION_INVALID";
        else if (groupQuantity < chosen.minimum) block = "MOQ_NOT_MET";
      }
    } else {
      const mixed = options.filter(
        (option) => option.modality === "mixed_wholesale" && allowedMixed(option, selection),
      );
      // Count only lines that can actually participate in this offer's mixed purchase.
      const eligibleLines = grouped.filter((line) =>
        products.some(
          (p) =>
            p.productId === line.productId &&
            p.options.some(
              (option) =>
                compatible(option, line) && usable(option) && option.modality === "mixed_wholesale",
            ),
        ),
      );
      groupQuantity = eligibleLines.reduce((sum, line) => sum + line.quantity, 0);
      if (mixed.length > 1) block = "COMMERCIAL_OPTIONS_AMBIGUOUS";
      else if (mixed.length === 1) {
        // Never let differing minima produce a half-Drop/half-Variado group.
        const group = authorizedGroup(selection);
        const minima = eligibleLines.flatMap(
          (line) =>
            products
              .find((p) => p.productId === line.productId)
              ?.options.filter(
                (option) =>
                  compatible(option, line) &&
                  usable(option) &&
                  option.modality === "mixed_wholesale" &&
                  allowedMixed(option, line),
              )
              .map((option) => option.minimum) ?? [],
        );
        minimum = Math.max(group?.minimum ?? mixed[0].minimum, ...minima);
        if (groupQuantity >= minimum) chosen = mixed[0];
      }
      if (!chosen) {
        const drop = options.filter(
          (option) => option.modality === "drop" && selection.quantity >= option.minimum,
        );
        if (drop.length > 1) block = "COMMERCIAL_OPTIONS_AMBIGUOUS";
        else chosen = drop[0];
      }
      if (!chosen && !block) block = mixed.length ? "MOQ_NOT_MET" : "MODALITY_UNAVAILABLE";
    }
    const unitCents = chosen ? cents(chosen.purchasePrice) : null;
    return {
      selection,
      listingId: !block ? (chosen?.listingId ?? null) : null,
      modality: !block ? (chosen?.modality ?? null) : null,
      unitPrice: !block ? (chosen?.purchasePrice ?? null) : null,
      subtotalCents: !block && unitCents !== null ? unitCents * BigInt(selection.quantity) : null,
      groupQuantity,
      minimum,
      remaining: minimum === null ? null : Math.max(0, minimum - groupQuantity),
      block,
    };
  });
  // Supplier floors remain supplier+store+modality scoped, even across separate groups.
  const supplierBlocks = new Map<PurchasePreview, string>();
  for (const row of result) {
    if (row.block || !row.modality) continue;
    const option = products
      .find((p) => p.productId === row.selection.productId)
      ?.options.find((o) => o.listingId === row.listingId && compatible(o, row.selection));
    if (!option) continue;
    const peers = result.filter(
      (peer) =>
        !peer.block &&
        peer.modality === row.modality &&
        peer.selection.storeId === row.selection.storeId &&
        peer.selection.supplierId === row.selection.supplierId,
    );
    const quantity = peers.reduce((sum, peer) => sum + peer.selection.quantity, 0);
    const amount = peers.reduce((sum, peer) => sum + (peer.subtotalCents ?? 0n), 0n);
    const minimumValue = option.supplierMinimumValue
      ? cents(option.supplierMinimumValue, true)
      : 0n;
    let block: string | null = null;
    if (
      (option.supplierMinimum !== null &&
        option.supplierMinimum !== undefined &&
        !positive(option.supplierMinimum)) ||
      minimumValue === null
    )
      block = "COMMERCIAL_CONFIGURATION_REQUIRED";
    else if (quantity < (option.supplierMinimum ?? 1)) block = "MOQ_NOT_MET";
    else if (amount < (minimumValue ?? 0n)) block = "MIN_ORDER_VALUE_NOT_MET";
    if (block) {
      // Defer mutations so every peer evaluates the same original authoritative preview.
      supplierBlocks.set(row, block);
    }
  }
  return result.map((row) =>
    row.block || supplierBlocks.has(row)
      ? {
          ...row,
          block: row.block ?? supplierBlocks.get(row) ?? null,
          listingId: null,
          modality: null,
          unitPrice: null,
          subtotalCents: null,
        }
      : row,
  );
}

/** Never include preview prices, supplier ids or owners in the final checkout payload. */
export function purchaseIntent(preview: readonly PurchasePreview[]) {
  if (!preview.length || preview.some((line) => line.block || !line.listingId)) return null;
  return preview.map((line) => ({
    listingId: line.listingId,
    variantId: line.selection.variantId,
    quantity: line.selection.quantity,
    modality: line.modality,
  }));
}
