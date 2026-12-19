export const groceryUnits = {
  unit: "Unidade",
  package: "Pacote",
  box: "Caixa",
  bundle: "Fardo",
} as const;
export type GroceryUnit = keyof typeof groceryUnits;
export function validCaptureBarcode(value: string) {
  if (!/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(value)) return false;
  const digits = [...value].map(Number);
  const check = digits.pop();
  const sum = digits.reverse().reduce((s, n, i) => s + n * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}
export function validCaptureDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T12:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
export function groceryCategories<
  T extends { id: string; slug?: string | null; parent_id?: string | null; name: string },
>(items: readonly T[], selectedId = "") {
  const root = items.find((c) => c.slug === "supermercado");
  if (!root) return items.filter((item) => item.id === selectedId);
  const ids = new Set([root.id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const item of items)
      if (
        item.parent_id &&
        ids.has(item.parent_id) &&
        !ids.has(item.id) &&
        !/hortifruti/i.test(item.name)
      ) {
        ids.add(item.id);
        changed = true;
      }
  }
  return items.filter((item) => ids.has(item.id) || item.id === selectedId);
}

export function groceryUnitSuggestion(value: string | undefined): GroceryUnit | "" {
  const map: Record<string, GroceryUnit> = {
    unidade: "unit",
    pacote: "package",
    caixa: "box",
    fardo: "bundle",
    unit: "unit",
    package: "package",
    box: "box",
    bundle: "bundle",
  };
  return map[value?.trim().toLowerCase() ?? ""] ?? "";
}

/** Reference lists never suggest unrelated legacy brands before an operator searches. */
export function contextualBrandChoices<T extends { id: string }>(
  filtered: readonly T[],
  query: string,
  selectedId: string,
) {
  return query.trim() ? filtered : filtered.filter((item) => item.id === selectedId);
}

// These are the exact references seeded for the former footwear catalog.
// This is a presentation scope, not a brand ban: explicit searches and existing
// selections remain valid, and no reference or product is deleted or renamed.
const previousBrandSeeds = new Map([
  ["nike", "nike"],
  ["adidas", "adidas"],
  ["new balance", "new-balance"],
  ["asics", "asics"],
  ["vans", "vans"],
  ["puma", "puma"],
  ["fila", "fila"],
  ["mizuno", "mizuno"],
  ["olympikus", "olympikus"],
  ["reebok", "reebok"],
  ["converse", "converse"],
  ["under armour", "under-armour"],
]);
export function groceryBrands<T extends { id: string; name: string; slug?: string | null }>(
  items: readonly T[],
  selectedId = "",
) {
  return items.filter((item) => {
    if (item.id === selectedId) return true;
    const key = item.name.trim().replace(/\s+/g, " ").toLowerCase();
    return !previousBrandSeeds.has(key) || previousBrandSeeds.get(key) !== item.slug;
  });
}
