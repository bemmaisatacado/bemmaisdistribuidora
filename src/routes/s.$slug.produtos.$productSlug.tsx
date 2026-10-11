// @ts-nocheck -- generated database types are out of date with the live schema
import { Link, createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { formatStorePrice } from "@/lib/storefront";
import { readCart, writeCart } from "@/lib/store-cart";
import { applyPublishedSeo } from "@/lib/store-seo";
import { ProductRichContent } from "@/components/storefront/ProductRichContent";

export const Route = createFileRoute("/s/$slug/produtos/$productSlug")({ component: ProductPage });
type Variant = {
  id: string;
  sku: string;
  attributes: Record<string, string>;
  stock_controlled: boolean;
  available: boolean;
  available_quantity: number | null;
};
type ProductData = {
  listing: {
    id: string;
    retail_price: number;
    compare_at_price: number | null;
    modality: string;
    commercial_config?: { moq?: number };
  };
  product: {
    name: string;
    slug: string;
    description: string | null;
    images: string[];
    variants: Variant[];
    category: { name: string; slug: string } | null;
    content_blocks?: { id: string; type: string; config: Record<string, unknown> }[];
  };
};
function ProductPage() {
  const { slug, productSlug } = Route.useParams();
  const store = useQuery({
    queryKey: ["public-store-contact", slug],
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("public_storefront", { _slug: slug });
      if (error) throw error;
      return data as unknown as { store?: { whatsapp?: string | null } } | null;
    },
  });
  const q = useQuery({
    queryKey: ["store-product", slug, productSlug],
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("public_storefront_product", {
        _slug: slug,
        _product_slug: productSlug,
      });
      if (error) throw error;
      return data as unknown as ProductData | null;
    },
  });
  const [image, setImage] = useState(0);
  const [variantId, setVariantId] = useState("");
  const [qty, setQty] = useState(1);
  useEffect(() => {
    if (!store.data?.store || !q.data) return;
    applyPublishedSeo(store.data.store, {
      title: q.data.product.name,
      description: q.data.product.description,
      social_image: q.data.product.images?.[0],
    });
  }, [q.data, store.data]);
  if (q.isLoading) return <main className="min-h-screen p-8">Carregando produto…</main>;
  if (!q.data)
    return (
      <main className="grid min-h-screen place-items-center p-8">
        <div className="text-center">
          <h1 className="text-2xl font-bold">Produto indisponível</h1>
          <Link to="/s/$slug/catalogo" params={{ slug }} className="mt-4 inline-block underline">
            Voltar ao catálogo
          </Link>
        </div>
      </main>
    );
  const { product, listing } = q.data;
  const selected = product.variants.find((v) => v.id === variantId) || product.variants[0];
  const attributes = Object.entries(
    product.variants.reduce<Record<string, Set<string>>>((all, v) => {
      Object.entries(v.attributes || {}).forEach(([key, value]) =>
        (all[key] ??= new Set()).add(value),
      );
      return all;
    }, {}),
  ).map(([key, values]) => [key, [...values]] as const);
  const add = () => {
    if (!selected || !selected.available) return;
    const cart = readCart(slug);
    const key = `${listing.id}:${selected.id}`;
    const existing = cart.items.find((i) => i.key === key);
    const next = {
      ...cart,
      items: existing
        ? cart.items.map((i) =>
            i.key === key
              ? {
                  ...i,
                  quantity: Math.min(i.quantity + qty, selected.available_quantity ?? 999),
                  price: listing.retail_price,
                }
              : i,
          )
        : [
            ...cart.items,
            {
              key,
              listingId: listing.id,
              variantId: selected.id,
              name: product.name,
              sku: selected.sku,
              price: listing.retail_price,
              quantity: Math.min(qty, selected.available_quantity ?? 999),
              available: selected.available_quantity,
            },
          ],
    };
    writeCart(next);
  };
  return (
    <main className="mx-auto min-h-screen max-w-7xl px-5 py-7 sm:px-6">
      <Link to="/s/$slug/catalogo" params={{ slug }} className="text-sm text-slate-500">
        ← Catálogo
      </Link>
      <div className="mt-6 grid gap-8 lg:grid-cols-2">
        <section>
          <div className="aspect-square overflow-hidden rounded-2xl bg-stone-100">
            {product.images?.[image] ? (
              <img
                src={product.images[image]}
                alt={product.name}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="grid h-full place-items-center text-slate-400">Sem imagem</div>
            )}
          </div>
          {product.images?.length > 1 ? (
            <div className="mt-3 flex gap-2 overflow-x-auto">
              {product.images.map((src, i) => (
                <button
                  key={src}
                  onClick={() => setImage(i)}
                  className={`h-16 w-16 shrink-0 overflow-hidden rounded-lg border ${i === image ? "border-black" : "border-transparent"}`}
                >
                  <img src={src} alt="" className="h-full w-full object-cover" />
                </button>
              ))}
            </div>
          ) : null}
        </section>
        <section>
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            {product.category?.name || "Produto"}
          </p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">{product.name}</h1>
          <div className="mt-5 flex items-center gap-3">
            <strong className="text-2xl">{formatStorePrice(listing.retail_price)}</strong>
            {listing.compare_at_price && listing.compare_at_price > listing.retail_price ? (
              <s className="text-slate-400">{formatStorePrice(listing.compare_at_price)}</s>
            ) : null}
          </div>
          {["drop", "wholesale", "mixed_wholesale", "closed_grade"].includes(listing.modality) ? (
            <p className="mt-3 text-sm text-slate-600">
              A modalidade, os mínimos e a composição da compra serão validados antes de confirmar o
              pedido. Condições ainda não configuradas impedem a compra.
            </p>
          ) : null}
          {attributes.map(([name, values]) => (
            <fieldset key={name} className="mt-6">
              <legend className="mb-2 text-sm font-semibold capitalize">{name}</legend>
              <div className="flex flex-wrap gap-2">
                {values.map((value) => (
                  <button
                    key={value}
                    onClick={() => {
                      const found = product.variants.find(
                        (v) => v.attributes?.[name] === value && v.available,
                      );
                      if (found) setVariantId(found.id);
                    }}
                    className={`rounded-lg border px-3 py-2 text-sm ${selected?.attributes?.[name] === value ? "border-black bg-black text-white" : "border-slate-200"}`}
                  >
                    {value}
                  </button>
                ))}
              </div>
            </fieldset>
          ))}
          {selected ? (
            <p
              className={`mt-5 text-sm ${selected.available ? "text-emerald-700" : "text-red-600"}`}
            >
              {selected.available
                ? selected.stock_controlled
                  ? `${selected.available_quantity} disponível(is)`
                  : "Disponível"
                : "Indisponível"}{" "}
              · SKU {selected.sku}
            </p>
          ) : null}
          <div className="mt-5 flex gap-3">
            <div className="flex items-center rounded-lg border">
              <button
                aria-label="Diminuir quantidade"
                onClick={() => setQty(Math.max(1, qty - 1))}
                className="px-3 py-3"
              >
                −
              </button>
              <span className="min-w-8 text-center">{qty}</span>
              <button
                aria-label="Aumentar quantidade"
                onClick={() => setQty(Math.min(qty + 1, selected?.available_quantity ?? 999))}
                className="px-3 py-3"
              >
                +
              </button>
            </div>
            <button
              disabled={!selected?.available}
              onClick={add}
              className="flex-1 rounded-lg bg-black px-5 py-3 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              Adicionar ao carrinho
            </button>
          </div>
          {store.data?.store?.whatsapp ? (
            <a
              href={`https://wa.me/${store.data.store.whatsapp.replace(/\D/g, "")}?text=${encodeURIComponent(`Olá! Tenho interesse no produto ${product.name}: ${typeof window === "undefined" ? "" : window.location.href}`)}`}
              target="_blank"
              rel="noreferrer"
              className="mt-3 inline-flex text-sm font-semibold underline"
            >
              Falar sobre este produto
            </a>
          ) : null}
          {product.description ? (
            <div className="mt-9 border-t pt-6">
              <h2 className="font-bold">Descrição</h2>
              <p className="mt-2 whitespace-pre-line text-sm leading-6 text-slate-600">
                {product.description}
              </p>
            </div>
          ) : null}
        </section>
      </div>
      <ProductRichContent blocks={product.content_blocks} />
    </main>
  );
}
