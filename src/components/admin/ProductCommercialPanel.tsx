import { STATUS_LABEL } from "@/lib/admin/format";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import {
  catalogDecimal,
  productCommercialData,
  productOperationError,
  type CatalogRpc,
} from "@/lib/catalog/product-operations";
import { Panel, Btn, Field, TextInput, SelectInput, ErrorNote } from "./ui";
import { brl, MODALITY_LABEL } from "@/lib/admin/format";
type Modality = "drop" | "mixed_wholesale" | "closed_grade";
export function ProductCommercialPanel({
  productId,
  actorId,
  onSaved,
}: {
  productId: string;
  actorId: string;
  onSaved?: () => unknown;
}) {
  const query = useQuery({
    queryKey: ["product-commercial", actorId, productId],
    queryFn: async () => {
      const result = await (supabase as unknown as CatalogRpc).rpc("admin_product_commercial", {
        _product_id: productId,
      });
      if (result.error) throw Error(productOperationError(result.error.message));
      return productCommercialData.parse(result.data);
    },
  });
  const [offer, setOffer] = useState(""),
    [supplier, setSupplier] = useState(""),
    [variant, setVariant] = useState(""),
    [modality, setModality] = useState<Modality>("drop");
  const [cost, setCost] = useState(""),
    [markup, setMarkup] = useState(""),
    [moq, setMoq] = useState("1"),
    [listing, setListing] = useState(""),
    [retail, setRetail] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null),
    [success, setSuccess] = useState(false);
  const data = query.data,
    chosenOffer = data?.offers.find((o) => o.id === offer),
    price = data?.prices.find(
      (p) => p.offerId === offer && p.variantId === variant && p.modality === modality,
    );
  function loadCost(offerId: string, variantId: string, mode: Modality) {
    setCost(
      data?.prices.find(
        (p) => p.offerId === offerId && p.variantId === variantId && p.modality === mode,
      )?.cost ?? "",
    );
    setMarkup("");
    setSuccess(false);
  }
  async function save() {
    setBusy(true);
    setError(null);
    setSuccess(false);
    try {
      if (!variant) throw Error("Selecione o SKU.");
      if (!offer && !supplier)
        throw Error("Selecione o fornecedor ou estoque próprio da plataforma.");
      const result = await (supabase as unknown as CatalogRpc).rpc("save_catalog_commercial", {
        _product_id: productId,
        _variant_id: variant,
        _offer_id: offer || null,
        _supplier_id: supplier || null,
        _modality: modality,
        _cost: catalogDecimal(cost),
        _markup: markup.trim() ? catalogDecimal(markup) : null,
        _moq: Number(moq),
        _listing_id: listing || null,
        _retail: listing ? catalogDecimal(retail) : null,
      });
      if (result.error) throw Error(productOperationError(result.error.message));
      if (typeof result.data === "string") setOffer(result.data);
      await query.refetch();
      await Promise.resolve(onSaved?.());
      setSuccess(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível salvar.");
    } finally {
      setBusy(false);
    }
  }
  if (query.isLoading)
    return (
      <Panel title="Comercial">
        <p className="p-5">Carregando condições comerciais…</p>
      </Panel>
    );
  if (query.error)
    return (
      <Panel title="Comercial">
        <div className="space-y-3 p-5">
          <ErrorNote error={query.error} />
          <Btn onClick={() => void query.refetch()}>Tentar novamente</Btn>
        </div>
      </Panel>
    );
  return (
    <div className="space-y-5">
      <Panel
        title="Custo, fornecimento e venda"
        description="Área exclusiva do Administração geral. Custo fica na oferta; preço de venda fica na loja. Nenhum valor financeiro é gravado no produto do catálogo."
      >
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <Field label="Oferta">
            <SelectInput
              value={offer}
              onChange={(e) => {
                setOffer(e.target.value);
                const o = data?.offers.find((o) => o.id === e.target.value);
                const mode = o?.modalities[0] ?? "drop";
                setModality(mode);
                loadCost(e.target.value, variant, mode);
                setListing("");
              }}
            >
              <option value="">Criar / reutilizar oferta</option>
              {data?.offers.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.supplier} · {STATUS_LABEL[o.status] ?? "Não informado"}
                </option>
              ))}
            </SelectInput>
          </Field>
          {!offer && (
            <Field label="Fornecedor / proprietário comercial">
              <SelectInput value={supplier} onChange={(e) => setSupplier(e.target.value)}>
                <option value="">Selecione</option>
                {data?.organizations.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                    {o.platform ? " · estoque próprio" : ""}
                  </option>
                ))}
              </SelectInput>
            </Field>
          )}
          <Field label="Variante / SKU">
            <SelectInput
              value={variant}
              onChange={(e) => {
                setVariant(e.target.value);
                loadCost(offer, e.target.value, modality);
              }}
            >
              <option value="">Selecione</option>
              {data?.variants.map((v) => (
                <option key={v.id} value={v.id}>
                  {Object.values(v.attributes)
                    .filter((v) => typeof v === "string")
                    .join(" · ")}{" "}
                  · {v.sku}
                </option>
              ))}
            </SelectInput>
          </Field>
          <Field label="Modalidade">
            <SelectInput
              value={modality}
              onChange={(e) => {
                const value = e.target.value as Modality;
                setModality(value);
                loadCost(offer, variant, value);
              }}
            >
              {(
                chosenOffer?.modalities ??
                (["drop", "mixed_wholesale", "closed_grade"] as Modality[])
              ).map((m) => (
                <option key={m} value={m}>
                  {MODALITY_LABEL[m]}
                </option>
              ))}
            </SelectInput>
          </Field>
          {!offer && (
            <Field label="Pedido mínimo da nova oferta">
              <TextInput
                type="number"
                min={1}
                max={1000000}
                value={moq}
                onChange={(e) => setMoq(e.target.value)}
              />
            </Field>
          )}
          <Field
            label="Custo base do fornecedor por SKU (R$)"
            hint="Custo base compartilhado pelas modalidades da oferta."
          >
            <TextInput
              inputMode="decimal"
              value={cost}
              onChange={(e) => setCost(e.target.value)}
              placeholder="0,00"
            />
          </Field>
          <Field
            label="Acréscimo sobre custo (%) — opcional"
            hint="Acréscimo sobre o custo não é margem sobre venda. Em branco preserva as regras atuais."
          >
            <TextInput
              inputMode="decimal"
              value={markup}
              onChange={(e) => setMarkup(e.target.value)}
              placeholder="Manter regra atual"
            />
          </Field>
          <p className="text-sm text-warning sm:col-span-2">
            Ao informar acréscimo, a regra será por SKU e modalidade e valerá para todas as ofertas
            desse SKU. Promoções ou regras de maior precedência podem alterar o resultado. Confira o
            preço resolvido pelo banco após salvar.
          </p>
          <Field label="Preço de venda ao consumidor — loja">
            <SelectInput
              value={listing}
              onChange={(e) => {
                setListing(e.target.value);
                setRetail(data?.listings.find((l) => l.id === e.target.value)?.price ?? "");
              }}
            >
              <option value="">Não alterar preço de loja</option>
              {data?.listings
                .filter((l) => !l.offerId || l.offerId === offer)
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} · {MODALITY_LABEL[l.modality]}
                  </option>
                ))}
            </SelectInput>
          </Field>
          {listing && (
            <Field label="Preço de venda desta loja (R$)">
              <TextInput
                inputMode="decimal"
                value={retail}
                onChange={(e) => setRetail(e.target.value)}
              />
            </Field>
          )}
          {!data?.listings.length && (
            <p className="text-sm text-muted-foreground sm:col-span-2">
              Ainda não há loja vinculada. O preço público é configurado em um listing real no
              módulo Lojas; não criamos uma loja ou publicação fictícia.
            </p>
          )}
          <div className="space-y-3 sm:col-span-2">
            <ErrorNote error={error} />
            {success && (
              <p role="status" className="text-success">
                Condições salvas. Os valores abaixo vêm do banco.
              </p>
            )}
            <Btn disabled={busy || !data?.variants.length} onClick={() => void save()}>
              {busy ? "Salvando…" : "Salvar condições comerciais"}
            </Btn>
          </div>
        </div>
      </Panel>
      <Panel
        title="Preços e margens resolvidos no banco"
        description="Margem bruta antes de impostos, frete, taxas e demais despesas. Não representa lucro líquido."
      >
        <div className="space-y-3 p-5">
          {price ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <p>
                Custo fornecedor: <strong>{brl(price.cost)}</strong>
              </p>
              <p>
                Acréscimo BemMais: <strong>{brl(price.platformAmount)}</strong>
              </p>
              <p>
                Preço de fornecimento ao revendedor: <strong>{brl(price.supplyPrice)}</strong>
              </p>
              <p>
                Margem bruta BemMais sobre fornecimento:{" "}
                <strong>
                  {price.grossMarginPercent === null
                    ? "Não calculável"
                    : price.grossMarginPercent + "%"}
                </strong>
              </p>
              {price.retailMargins.map((m) => (
                <p className="sm:col-span-2" key={m.listingId}>
                  Venda em {m.store}:{" "}
                  <strong>{m.price === null ? "Preço não informado" : brl(m.price)}</strong> ·
                  margem bruta da loja:{" "}
                  <strong className={m.marginPercent?.startsWith("-") ? "text-danger" : ""}>
                    {m.marginPercent === null ? "Não calculável" : m.marginPercent + "%"}
                  </strong>
                </p>
              ))}
              <p className="text-xs text-muted-foreground sm:col-span-2">
                {price.ruleId
                  ? "Regra ativa aplicada pelo motor SQL."
                  : "Sem regra aplicável: nenhum acréscimo BemMais foi aplicado."}
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              Selecione oferta, SKU e modalidade com custo cadastrado para visualizar valores reais.
            </p>
          )}
          <Link to="/admin/precos" className="text-sm font-semibold text-primary underline">
            Abrir regras e simulador de preços
          </Link>
        </div>
      </Panel>
    </div>
  );
}
