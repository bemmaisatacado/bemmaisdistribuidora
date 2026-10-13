import { useState } from "react";
import type { PurchaseScope } from "@/lib/orders/purchase-contract";
import {
  purchaseIntent,
  purchaseLabels,
  purchasePriceRows,
  previewPurchase,
  type PurchaseProduct,
  type PurchaseSelection,
} from "@/lib/orders/reseller-cart";

/** Internal-only composition. Mount only after an authorized backend returns a scoped DTO.
 * No query, public route, price cache or separate cart persistence is introduced here.
 */
export function PurchaseCatalog({
  products,
  selections,
  onChange,
  state,
  scope,
}: {
  products: PurchaseProduct[];
  selections: PurchaseSelection[];
  onChange: (selections: PurchaseSelection[]) => void;
  state: "ready" | "loading" | "unavailable" | "error";
  scope?: PurchaseScope;
}) {
  const [search, setSearch] = useState("");
  const preview = previewPurchase(products, selections, scope);
  if (state !== "ready")
    return (
      <p role="status">
        {state === "loading"
          ? "Carregando condições comerciais…"
          : state === "error"
            ? "Não foi possível carregar as condições comerciais."
            : "Catálogo de compra indisponível até configurar e homologar a consulta autorizada."}
      </p>
    );
  return (
    <section className="space-y-6">
      <header>
        <h2 className="text-2xl font-bold">Catálogo de compra</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Preços de compra estimados. O servidor valida modalidade, mínimos, disponibilidade e
          cobrança ao confirmar.
        </p>
      </header>
      <label className="block text-sm font-semibold">
        Buscar produto
        <input
          className="mt-2 block w-full rounded-lg border bg-background p-3"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
      <div className="grid gap-6 md:grid-cols-2">
        {products
          .filter((product) =>
            product.name.toLocaleLowerCase("pt-BR").includes(search.toLocaleLowerCase("pt-BR")),
          )
          .map((product) => (
            <article
              key={product.productId}
              className="min-w-0 space-y-4 rounded-xl bg-surface-elevated p-5"
            >
              <h3 className="text-lg font-bold">{product.name}</h3>
              {purchasePriceRows(product).map((row) => (
                <p key={`${row.listingId}:${row.variantIds.join(":")}`} className="text-sm">
                  {row.label} · {row.supplier}:{" "}
                  {row.price ? `R$ ${row.price.replace(".", ",")}` : row.reason}{" "}
                  {row.available && `· mínimo ${row.minimum}`}
                  {row.skus && (
                    <span className="block text-xs text-muted-foreground">SKU: {row.skus}</span>
                  )}
                </p>
              ))}
              {product.variants.map((variant) => (
                <div key={variant.variantId} className="space-y-2">
                  <p className="text-sm font-semibold">
                    {variant.sku} ·{" "}
                    {Object.entries(variant.attributes)
                      .map(([key, value]) => `${key}: ${value}`)
                      .join(" · ")}
                  </p>
                  {product.options
                    .filter(
                      (option, index, options) =>
                        option.eligible &&
                        option.variants.includes(variant.variantId) &&
                        options.findIndex(
                          (other) =>
                            other.offerId === option.offerId &&
                            other.storeId === option.storeId &&
                            (other.modality === "closed_grade") ===
                              (option.modality === "closed_grade"),
                        ) === index,
                    )
                    .map((option) => {
                      const mode = option.modality === "closed_grade" ? "closed_grade" : "auto";
                      const found = selections.find(
                        (line) =>
                          line.productId === product.productId &&
                          line.variantId === variant.variantId &&
                          line.offerId === option.offerId &&
                          line.storeId === option.storeId &&
                          line.mode === mode,
                      );
                      return (
                        <label
                          key={`${option.listingId}:${mode}`}
                          className="flex flex-wrap items-center justify-between gap-2 text-sm"
                        >
                          {option.supplierName} ·{" "}
                          {mode === "auto"
                            ? "Drop / Variado automático"
                            : purchaseLabels.closed_grade}
                          <input
                            aria-label={`Quantidade ${variant.sku}, ${option.supplierName}, ${mode}`}
                            className="w-24 rounded-lg border bg-background p-2"
                            type="number"
                            min={0}
                            step={1}
                            value={found?.quantity ?? 0}
                            onChange={(event) => {
                              const quantity = Number(event.target.value);
                              if (!Number.isSafeInteger(quantity) || quantity < 0) return;
                              const rest = selections.filter((line) => line !== found);
                              onChange(
                                quantity
                                  ? [
                                      ...rest,
                                      {
                                        productId: product.productId,
                                        variantId: variant.variantId,
                                        quantity,
                                        offerId: option.offerId,
                                        supplierId: option.supplierId,
                                        storeId: option.storeId,
                                        mode,
                                      },
                                    ]
                                  : rest,
                              );
                            }}
                          />
                        </label>
                      );
                    })}
                </div>
              ))}
            </article>
          ))}
      </div>
      {!products.length && <p>Nenhum produto de compra disponível.</p>}
      <section aria-label="Prévia comercial do carrinho" className="space-y-3" aria-live="polite">
        <h3 className="text-lg font-bold">Sua intenção de compra</h3>
        {!preview.length && <p>Selecione as variantes e quantidades para começar.</p>}
        {preview.map((line, index) => (
          <div
            key={`${line.selection.variantId}:${index}`}
            className="rounded-lg bg-surface-elevated p-3 text-sm"
          >
            <p>
              {products.find((product) => product.productId === line.selection.productId)?.name} ·{" "}
              {line.selection.quantity} unidade(s) ·{" "}
              {line.modality ? purchaseLabels[line.modality] : "Indisponível"}
            </p>
            {line.unitPrice && <p>Prévia: R$ {line.unitPrice.replace(".", ",")} por unidade</p>}
            {line.minimum !== null && (
              <p>
                {line.groupQuantity}/{line.minimum} elegíveis · faltam {line.remaining}
                <progress
                  className="mt-1 block w-full"
                  aria-label="Progresso do mínimo comercial"
                  value={Math.min(line.groupQuantity, line.minimum)}
                  max={line.minimum}
                />
              </p>
            )}
            {line.block && <p role="status">Compra bloqueada: {line.block}</p>}
          </div>
        ))}
        {preview.length > 0 && !purchaseIntent(preview) && (
          <p>
            Complete as condições indicadas antes de confirmar. Nenhum preço desta prévia é cobrança
            final.
          </p>
        )}
      </section>
    </section>
  );
}
