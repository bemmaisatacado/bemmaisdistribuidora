import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { PurchaseCatalog } from "@/components/reseller/purchase-catalog";
import { parsePurchaseCatalog } from "@/lib/orders/purchase-catalog-dto";
import type { PurchaseSelection } from "@/lib/orders/reseller-cart";

export const Route = createFileRoute("/_authenticated/compras")({ component: Purchases });

type CatalogClient = {
  rpc: (
    name: "reseller_purchase_catalog",
    args: {
      _organization_id: string;
      _store_id: string;
      _search: string;
      _page: number;
      _page_size: number;
    },
  ) => PromiseLike<{ data: unknown; error: unknown }>;
};

function Purchases() {
  const { user } = Route.useRouteContext();
  const [storeId, setStoreId] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selections, setSelections] = useState<PurchaseSelection[]>([]);
  const stores = useQuery({
    queryKey: ["purchase-stores", user.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("stores")
        .select("id,name,organization_id")
        .filter("status", "eq", "published")
        .order("name");
      if (error) throw new Error("Lojas indisponíveis.");
      return data;
    },
  });
  const store = stores.data?.find((item) => item.id === storeId);
  const catalog = useQuery({
    queryKey: ["purchase-catalog", user.id, store?.organization_id, storeId, search, page],
    enabled: Boolean(store),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    queryFn: async () => {
      if (!store) throw new Error("Selecione sua loja.");
      const { data, error } = await (supabase as unknown as CatalogClient).rpc(
        "reseller_purchase_catalog",
        {
          _organization_id: store.organization_id,
          _store_id: store.id,
          _search: search.trim(),
          _page: page,
          _page_size: 20,
        },
      );
      if (error)
        throw new Error(
          "Consulta comercial indisponível ou acesso não autorizado. A configuração do backend precisa ser verificada.",
        );
      // These projection facts follow a successful SQL authorization, not user input.
      // The RPC independently checks membership, permission and capabilities per option.
      const result = parsePurchaseCatalog(data, {
        userId: user.id,
        organizationId: store.organization_id,
        storeId: store.id,
        activeMember: true,
        canReadSupplyPrices: true,
        allowedModalities: ["drop", "mixed_wholesale", "closed_grade"],
      });
      if (result.error)
        throw new Error("Resposta comercial inválida. Nenhuma compra foi iniciada.");
      return result;
    },
  });
  function reset() {
    setSelections([]);
    setPage(1);
  }
  return (
    <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-8">
      <header>
        <h1 className="text-3xl font-bold">Compras BemMais</h1>
        <p>Catálogo interno e prévia comercial para sua organização. Não é a loja pública.</p>
      </header>
      <label className="block">
        Sua loja
        <select
          className="mt-2 block w-full rounded border p-3"
          value={storeId}
          onChange={(event) => {
            reset();
            setStoreId(event.target.value);
          }}
        >
          <option value="">Selecione uma loja publicada</option>
          {stores.data?.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      {stores.isError && <p role="alert">Não foi possível consultar suas lojas.</p>}
      <label className="block">
        Buscar produtos
        <input
          className="mt-2 block w-full rounded border p-3"
          maxLength={120}
          value={search}
          onChange={(event) => {
            reset();
            setSearch(event.target.value);
          }}
        />
      </label>
      {catalog.isError && <p role="alert">{catalog.error.message}</p>}
      <PurchaseCatalog
        products={catalog.data?.products ?? []}
        scope={catalog.data?.scope}
        selections={selections}
        onChange={setSelections}
        state={
          !store
            ? "unavailable"
            : catalog.isPending
              ? "loading"
              : catalog.isError
                ? "error"
                : "ready"
        }
      />
      {catalog.data && (
        <nav aria-label="Paginação comercial" className="flex gap-4">
          <button
            disabled={page <= 1}
            onClick={() => {
              setSelections([]);
              setPage(page - 1);
            }}
          >
            Anterior
          </button>
          <span>Página {page}</span>
          <button
            disabled={page * 20 >= (catalog.data.total ?? 0)}
            onClick={() => {
              setSelections([]);
              setPage(page + 1);
            }}
          >
            Próxima
          </button>
        </nav>
      )}
      <section className="rounded bg-surface-elevated p-4" aria-label="Disponibilidade da compra">
        <p role="status">
          Finalização de compra indisponível: backend comercial ainda não homologado. Nenhum pedido,
          pagamento ou reserva será criado nesta tela.
        </p>
        <button disabled className="mt-3 rounded bg-muted px-4 py-3">
          Finalizar compra indisponível
        </button>
      </section>
    </main>
  );
}
