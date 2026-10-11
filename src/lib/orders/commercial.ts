/** Pure contract for trusted, server-resolved inputs. Never price a checkout in the browser. */
export type CommercialLine = { variantId: string; quantity: number; price: string };
export type CommercialContract = {
  modality: string;
  supplierModalities: string[];
  offerModalities: string[];
  unitSale: boolean;
  offerMinimum: number;
  supplierMinimum: number | null;
  supplierMinimumValue: string | null;
  specificAllowed: boolean | null;
  mixedMinimum: number | null;
  freeTextRules: string;
  grade: { variantId: string; quantity: number }[] | null;
};
const positive = (value: number) => Number.isSafeInteger(value) && value > 0;
const cents = (value: string): bigint | null => {
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return null;
  const [whole, decimal = ""] = value.split(".");
  return BigInt(whole) * 100n + BigInt(decimal.padEnd(2, "0"));
};
export function commercialError(
  contract: CommercialContract,
  lines: readonly CommercialLine[],
): string | null {
  const { modality } = contract;
  if (
    !contract.supplierModalities.includes(modality) ||
    !contract.offerModalities.includes(modality)
  )
    return "INVALID_MODALITY";
  if (!lines.length || lines.some((line) => !positive(line.quantity))) return "INVALID_ITEM";
  if (
    !positive(contract.offerMinimum) ||
    (contract.supplierMinimum !== null && !positive(contract.supplierMinimum))
  )
    return "COMMERCIAL_CONFIGURATION_REQUIRED";
  if (lines.some((line) => cents(line.price) === null || cents(line.price) === 0n))
    return "PRICE_UNAVAILABLE";
  const minimum = contract.offerMinimum;
  const total = lines.reduce((sum, line) => sum + line.quantity, 0);
  if (modality === "drop") {
    if (!contract.unitSale || contract.specificAllowed !== true) return "DROP_NOT_ALLOWED";
    // Explicit unit-sale permission does not silently waive a configured floor.
    if (lines.some((line) => line.quantity < minimum)) return "MOQ_NOT_MET";
  } else if (modality === "wholesale") {
    if (lines.some((line) => line.quantity < minimum)) return "MOQ_NOT_MET";
  } else if (modality === "mixed_wholesale") {
    if (contract.specificAllowed !== true || !positive(contract.mixedMinimum ?? 0))
      return "COMMERCIAL_CONFIGURATION_REQUIRED";
    if (contract.freeTextRules.trim()) return "COMMERCIAL_RULE_UNSTRUCTURED";
    if (total < Math.max(minimum, contract.mixedMinimum ?? 0)) return "MOQ_NOT_MET";
  } else if (modality === "closed_grade") {
    const grade = contract.grade;
    if (
      !grade?.length ||
      grade.some((entry) => !positive(entry.quantity)) ||
      new Set(grade.map((entry) => entry.variantId)).size !== grade.length
    )
      return "GRADE_CONFIGURATION_REQUIRED";
    const requested = new Map<string, number>();
    for (const line of lines)
      requested.set(line.variantId, (requested.get(line.variantId) ?? 0) + line.quantity);
    if (requested.size !== grade.length) return "GRADE_COMPOSITION_INVALID";
    const multiples = grade.map((entry) => (requested.get(entry.variantId) ?? 0) / entry.quantity);
    if (!positive(multiples[0]) || multiples.some((multiple) => multiple !== multiples[0]))
      return "GRADE_COMPOSITION_INVALID";
    if (total < minimum) return "MOQ_NOT_MET";
  } else return "COMMERCIAL_CONFIGURATION_REQUIRED";
  if (total < (contract.supplierMinimum ?? 1)) return "MOQ_NOT_MET";
  const minimumValue =
    contract.supplierMinimumValue === null ? 0n : cents(contract.supplierMinimumValue);
  if (minimumValue === null) return "COMMERCIAL_CONFIGURATION_REQUIRED";
  const value = lines.reduce(
    (sum, line) => sum + (cents(line.price) ?? 0n) * BigInt(line.quantity),
    0n,
  );
  return value < minimumValue ? "MIN_ORDER_VALUE_NOT_MET" : null;
}
