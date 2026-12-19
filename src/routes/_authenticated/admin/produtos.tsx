// @ts-nocheck -- generated database types are out of date with the live schema
import { groceryBrands, groceryCategories } from "@/lib/smartscan/grocery-capture";
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCatalogAdmin, useCatalogArchive } from "@/lib/admin/use-catalog-admin";
import { CatalogInstall } from "@/components/admin/CatalogInstall";
import { ProductRemovalButton } from "@/components/admin/ProductRemovalButton";
import { createFileRoute, Link, Outlet, useRouterState } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Copy, Grid2X2, List, PackagePlus, Plus } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Constants, type Database } from "@/integrations/supabase/types";
import {
  Badge,
  Btn,
  DataTable,
  Empty,
  FilterBar,
  MetricCard,
  PageHeader,
  Panel,
  Pager,
  SearchBox,
  SelectInput,
  TextInput,
} from "@/components/admin/ui";
import { pageRange, STATUS_LABEL } from "@/lib/admin/format";
import {
  MAX_VARIANT_COMBINATIONS,
  buildVariantMatrix,
  normalizeVariantValues,
  variantLabel,
} from "@/lib/catalog/identity";
import { readCategoryAttributeOptions } from "@/lib/catalog/category-attributes";
import {
  canContinueProductCreation,
  duplicateCandidateSummary,
  readProductDuplicateCandidates,
  type ProductDuplicateCandidate,
  type ProductDuplicateInput,
} from "@/lib/catalog/product-duplicates";
import {
  isValidProductLifecycleTransition,
  lifecycleTransitionRequest,
} from "@/lib/catalog/product-lifecycle";
import { useCatalogRefs } from "@/lib/admin/queries";
import { captureRequested } from "@/lib/smartscan/catalog-capture";
import { CatalogCaptureWizard } from "@/components/admin/CatalogCaptureWizard";
import { CatalogPhotoAssistant } from "@/components/admin/CatalogPhotoAssistant";
import {
  matchingCatalogReference,
  suggestedCatalogAttributes,
} from "@/lib/smartscan/catalog-photo";
import { toast } from "sonner";
import { CatalogReferencePicker } from "@/components/admin/CatalogReferencePicker";

type Status = Database["public"]["Enums"]["catalog_status"];
const db: any = supabase;
type DuplicateCandidateWithPreview = ProductDuplicateCandidate & { imageUrl: string | null };
export const Route = createFileRoute("/_authenticated/admin/produtos")({
  validateSearch: (search: Record<string, unknown>): { capturar?: boolean } => ({
    capturar: captureRequested(search.capturar),
  }),
  component: ProductRoute,
});

function ProductRoute() {
  const child = useRouterState({
    select: (state) =>
      state.matches.some((match) => match.routeId === "/_authenticated/admin/produtos/$productId"),
  });
  return child ? <Outlet /> : <Products />;
}

function Products() {
  const { user } = Route.useRouteContext();
  const admin = useCatalogAdmin(user.id);
  const archiveAccess = useCatalogArchive(user.id);
  const catalogRefs = useCatalogRefs();
  const { capturar } = Route.useSearch();
  const [page, setPage] = useState(0),
    [input, setInput] = useState(""),
    [query, setQuery] = useState(""),
    [status, setStatus] = useState<"" | Status>(""),
    [category, setCategory] = useState(""),
    [brand, setBrand] = useState(""),
    [image, setImage] = useState(""),
    [sku, setSku] = useState(""),
    [offer, setOffer] = useState(""),
    [view, setView] = useState<"table" | "cards">(() =>
      localStorage.getItem("catalog-view") === "cards" ? "cards" : "table",
    ),
    [create, setCreate] = useState<"quick" | "full" | "capture" | null>(() =>
      capturar ? "capture" : null,
    );
  useEffect(() => {
    const id = setTimeout(() => {
      setQuery(input);
      setPage(0);
    }, 300);
    return () => clearTimeout(id);
  }, [input]);
  useEffect(() => localStorage.setItem("catalog-view", view), [view]);
  const list = useQuery({
    queryKey: ["catalog-central", page, query, status, category, brand, image, sku, offer],
    queryFn: async () => {
      const { data, error } = await db.rpc("admin_catalog_search", {
        _query: query || null,
        _status: status || null,
        _category_id: category || null,
        _brand_id: brand || null,
        _image: image || null,
        _sku: sku || null,
        _offer: offer || null,
        _limit: 20,
        _offset: page * 20,
      });
      if (error) throw error;
      return { rows: data ?? [], count: data?.[0]?.total_count ?? 0 };
    },
  });
  const globalMetrics = useQuery({
    queryKey: ["catalog-metrics"],
    queryFn: async () => {
      const { data, error } = await db.rpc("admin_catalog_metrics");
      if (error) throw error;
      return data;
    },
  });
  const rows = useMemo(() => list.data?.rows ?? [], [list.data?.rows]);
  const metrics = useMemo(
    () => ({
      total: globalMetrics.data?.total ?? 0,
      active: globalMetrics.data?.active ?? 0,
      draft: globalMetrics.data?.draft ?? 0,
      noImage: globalMetrics.data?.without_image ?? 0,
      noOffer: globalMetrics.data?.without_offer ?? 0,
    }),
    [globalMetrics.data],
  );
  const archive = useMutation({
    mutationFn: async (product: { id: string; status: Status }) => {
      if (!isValidProductLifecycleTransition(product.status, "archived")) {
        throw new Error("Este status não permite arquivamento.");
      }
      const { error } = await db.rpc(
        "transition_product_lifecycle",
        lifecycleTransitionRequest(product.id, product.status, "archived"),
      );
      if (error) throw error;
    },
    onSuccess: () => list.refetch(),
  });
  const duplicate = useMutation({
    mutationFn: async (r: any) => {
      const variants = await supabase
        .from("product_variants")
        .select("attributes,is_active")
        .eq("product_id", r.id);
      if (variants.error) throw variants.error;
      const { error } = await db.rpc("create_product_master", {
        _name: `${r.name} (cópia)`,
        _slug: `${r.slug}-copia`,
        _variants: (variants.data ?? []).map((v) => ({
          attributes: v.attributes,
          is_active: v.is_active,
        })),
      });
      if (error) throw error;
    },
    onSuccess: () => list.refetch(),
  });
  const actions = (r: any) => (
    <div className="flex justify-end gap-1">
      <Link to="/admin/produtos/$productId" params={{ productId: r.id }}>
        <Btn variant="outline" className="h-8 text-xs">
          Editar produto
        </Btn>
      </Link>
      {(admin.data === true || archiveAccess.data === true) && <ProductRemovalButton product={r} />}
      <Btn variant="ghost" title="Duplicar" onClick={() => duplicate.mutate(r)}>
        <Copy className="h-4 w-4" />
      </Btn>
      {isValidProductLifecycleTransition(r.status, "archived") && (
        <Btn variant="ghost" title="Arquivar" onClick={() => archive.mutate(r)}>
          <Archive className="h-4 w-4" />
        </Btn>
      )}
    </div>
  );
  return (
    <>
      <PageHeader
        eyebrow="produto do catálogo"
        title="Central de Catálogo"
        description="Identidade global separada de ofertas, custos e lojas."
        actions={
          <>
            <Btn onClick={() => setCreate("capture")}>Cadastrar por foto</Btn>
            <Btn variant="outline" onClick={() => setCreate("quick")}>
              <PackagePlus className="h-4 w-4" /> Cadastro rápido
            </Btn>
            <Btn onClick={() => setCreate("full")}>
              <Plus className="h-4 w-4" /> Cadastro completo
            </Btn>
          </>
        }
      />
      {create !== "capture" && <CatalogInstall />}
      <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <MetricCard label="Produtos" value={metrics.total} />
        <MetricCard label="Ativos" value={globalMetrics.data?.active ?? "—"} />
        <MetricCard label="Rascunhos" value={globalMetrics.data?.draft ?? "—"} />
        <MetricCard label="Sem imagem" value={globalMetrics.data?.without_image ?? "—"} />
        <MetricCard label="Sem oferta" value={globalMetrics.data?.without_offer ?? "—"} />
      </div>
      <Panel>
        <FilterBar
          active={[status, category, brand, image, sku, offer].filter(Boolean).length}
          onClear={() => {
            setStatus("");
            setInput("");
            setCategory("");
            setBrand("");
            setImage("");
            setSku("");
            setOffer("");
          }}
        >
          <SearchBox
            value={input}
            onChange={setInput}
            placeholder="Nome, referência, marca ou SKU"
          />
          <SelectInput
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as Status);
              setPage(0);
            }}
            className="w-44"
          >
            <option value="">Todos os status</option>
            {Constants.public.Enums.catalog_status.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </SelectInput>
          <CatalogFilter
            label="Categoria"
            value={category}
            set={setCategory}
            options={groceryCategories(catalogRefs.data?.categories ?? [])}
          />
          <CatalogFilter
            label="Marca"
            value={brand}
            set={setBrand}
            options={groceryBrands(catalogRefs.data?.brands ?? [], brand)}
          />
          <SelectInput value={image} onChange={(e) => setImage(e.target.value)} className="w-36">
            <option value="">Imagem</option>
            <option value="yes">Com imagem</option>
            <option value="no">Sem imagem</option>
          </SelectInput>
          <SelectInput value={sku} onChange={(e) => setSku(e.target.value)} className="w-36">
            <option value="">SKU ativo</option>
            <option value="yes">Com SKU ativo</option>
            <option value="no">Sem SKU ativo</option>
          </SelectInput>
          <SelectInput value={offer} onChange={(e) => setOffer(e.target.value)} className="w-32">
            <option value="">Oferta</option>
            <option value="yes">Com oferta</option>
            <option value="no">Sem oferta</option>
          </SelectInput>
          <span className="ml-auto flex rounded-lg bg-secondary p-1">
            <Btn
              variant={view === "table" ? "primary" : "ghost"}
              className="h-8 px-2"
              onClick={() => setView("table")}
            >
              <List className="h-4 w-4" />
            </Btn>
            <Btn
              variant={view === "cards" ? "primary" : "ghost"}
              className="h-8 px-2"
              onClick={() => setView("cards")}
            >
              <Grid2X2 className="h-4 w-4" />
            </Btn>
          </span>
        </FilterBar>
        {view === "table" ? (
          <DataTable<any>
            rowKey={(r) => r.id}
            rows={rows}
            loading={list.isLoading}
            empty="Nenhum produto encontrado para estes filtros."
            columns={[
              {
                key: "p",
                label: "Produto",
                render: (r) => (
                  <div>
                    <p className="font-semibold">{r.name}</p>
                    <p className="text-xs text-muted-foreground">{r.reference || r.slug}</p>
                  </div>
                ),
              },
              {
                key: "brand",
                label: "Marca / categoria",
                render: (r) => (
                  <span>
                    {r.brand_name || "Sem marca"}
                    <br />
                    <small>{r.category_name || "Sem categoria"}</small>
                  </span>
                ),
              },
              {
                key: "sku",
                label: "Variantes / SKUs",
                render: (r) => r.variant_count ?? 0,
              },
              { key: "offer", label: "Ofertas", render: (r) => r.offer_count ?? 0 },
              { key: "status", label: "Status", render: (r) => <Badge value={r.status} /> },
              { key: "a", label: "", className: "text-right", render: actions },
            ]}
          />
        ) : (
          <div className="grid gap-3 p-5 sm:grid-cols-2 xl:grid-cols-3">
            {rows.length ? (
              rows.map((r: any) => (
                <article
                  key={r.id}
                  className="rounded-xl border border-border-subtle bg-surface-elevated p-4"
                >
                  <div className="flex justify-between gap-3">
                    <div>
                      <h2 className="font-semibold">{r.name}</h2>
                      <p className="text-xs text-muted-foreground">
                        {r.brand_name || "Sem marca"} · {r.category_name || "Sem categoria"}
                      </p>
                    </div>
                    <Badge value={r.status} />
                  </div>
                  <p className="mt-5 text-sm">
                    {r.variant_count ?? 0} variantes · {r.offer_count ?? 0} ofertas
                  </p>
                  {actions(r)}
                </article>
              ))
            ) : (
              <Empty text="Nenhum produto encontrado." />
            )}
          </div>
        )}
        <Pager page={page} setPage={setPage} total={list.data?.count} />
      </Panel>
      {create === "capture" ? (
        <CatalogCaptureWizard onClose={() => setCreate(null)} />
      ) : (
        create && <ProductWizard mode={create} onClose={() => setCreate(null)} />
      )}
    </>
  );
}

function CatalogFilter({
  label,
  value,
  set,
  options,
}: {
  label: string;
  value: string;
  set: (value: string) => void;
  options: { id: string; name: string }[];
}) {
  return (
    <SelectInput value={value} onChange={(e) => set(e.target.value)} className="w-40">
      <option value="">{label}</option>
      {options.map((option) => (
        <option key={option.id} value={option.id}>
          {option.name}
        </option>
      ))}
    </SelectInput>
  );
}

function ProductWizard({ mode, onClose }: { mode: "quick" | "full"; onClose: () => void }) {
  const qc = useQueryClient(),
    refs = useCatalogRefs();
  const [description, setDescription] = useState(""),
    [shortDescription, setShortDescription] = useState(""),
    [photoAttributes, setPhotoAttributes] = useState<Record<string, string>>({});
  const [step, setStep] = useState(0),
    [name, setName] = useState(""),
    [reference, setReference] = useState(""),
    [category, setCategory] = useState(""),
    [brand, setBrand] = useState(""),
    [matrixValues, setMatrixValues] = useState<Record<string, string[]>>({}),
    [duplicateCandidates, setDuplicateCandidates] = useState<
      DuplicateCandidateWithPreview[] | null
    >(null),
    [duplicateCheckError, setDuplicateCheckError] = useState<string | null>(null),
    [isCheckingDuplicates, setIsCheckingDuplicates] = useState(false);
  const finalStep = mode === "quick" ? 1 : 2;
  const matrixAttributes = useQuery({
    queryKey: ["category-variant-attributes", category],
    enabled: !!category,
    queryFn: async () => {
      const { data, error } = await db
        .from("category_attributes")
        .select("id,name,code,options,sort_order")
        .eq("category_id", category)
        .eq("is_variant", true)
        .order("sort_order");
      if (error) throw error;
      return data ?? [];
    },
  });
  const axes = useMemo(
    () =>
      (matrixAttributes.data ?? []).map((attribute) => ({
        code: attribute.code,
        values: matrixValues[attribute.code] ?? [],
      })),
    [matrixAttributes.data, matrixValues],
  );
  const matrix = useMemo(() => buildVariantMatrix(axes), [axes]);
  const canPersistMatrix = !matrixAttributes.isLoading && !matrix.exceedsLimit && matrix.count > 0;
  const toggleValue = (code: string, value: string) =>
    setMatrixValues((current) => {
      const selected = current[code] ?? [];
      return {
        ...current,
        [code]: selected.includes(value)
          ? selected.filter((item) => item !== value)
          : normalizeVariantValues([...selected, value]),
      };
    });
  const duplicateInput = (): ProductDuplicateInput => ({
    name,
    brandId: brand || null,
    reference: reference || null,
    categoryId: category || null,
    gtin: null,
  });
  const save = useMutation({
    mutationFn: async () => {
      if (!name.trim()) throw new Error("Informe o nome do produto.");
      if (!canPersistMatrix)
        throw new Error(
          "Selecione valores para todos os atributos de variante antes de criar o produto.",
        );
      const { error } = await db.rpc("create_product_master", {
        _name: name,
        _description: description || null,
        _short_description: shortDescription || null,
        _slug: name,
        _category_id: category || null,
        _brand_id: brand || null,
        _reference: reference || null,
        _variants: matrix.variants.map((variant) => ({
          ...variant,
          attributes: { ...photoAttributes, ...variant.attributes },
          sku: "",
          internal_code: "",
          gtin: null,
        })),
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(
        "Produto criado em rascunho. A foto de identificação não foi salva como imagem do produto.",
      );
      qc.invalidateQueries({ queryKey: ["catalog-central"] });
      onClose();
    },
  });
  const checkPossibleDuplicates = async () => {
    if (!name.trim()) {
      setDuplicateCheckError("Informe o nome do produto.");
      return;
    }
    if (!canPersistMatrix) {
      setDuplicateCheckError(
        "Selecione valores para todos os atributos de variante antes de criar o produto.",
      );
      return;
    }

    setDuplicateCheckError(null);
    setIsCheckingDuplicates(true);
    const input = duplicateInput();
    const { data, error } = await db.rpc("admin_find_product_duplicates", {
      _name: input.name,
      _brand_id: input.brandId,
      _reference: input.reference,
      _category_id: input.categoryId,
      _gtin: input.gtin,
      _limit: 8,
    });
    setIsCheckingDuplicates(false);

    if (error) {
      setDuplicateCheckError("Não foi possível verificar possíveis duplicidades.");
      return;
    }

    const candidates = readProductDuplicateCandidates(data);
    if (!candidates.length) {
      save.mutate();
      return;
    }

    const candidatesWithPreview = await Promise.all(
      candidates.map(async (candidate) => {
        if (!candidate.image_path) return { ...candidate, imageUrl: null };
        const { data: signedMedia } = await db.storage
          .from("product-media")
          .createSignedUrl(candidate.image_path, 60 * 10);
        return { ...candidate, imageUrl: signedMedia?.signedUrl ?? null };
      }),
    );
    setDuplicateCandidates(candidatesWithPreview);
  };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
      <section className="max-h-[90vh] w-full max-w-2xl overflow-auto rounded-2xl bg-surface-elevated p-6 shadow-float">
        <header className="mb-5 flex items-center justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-primary">
              {mode === "quick" ? "Cadastro rápido" : `Cadastro completo · etapa ${step + 1}/3`}
            </p>
            <h2 className="mt-1 text-xl font-bold">Novo produto do catálogo</h2>
          </div>
          <Btn variant="ghost" onClick={onClose}>
            Cancelar
          </Btn>
        </header>
        {step === 0 && (
          <div className="grid gap-4">
            <CatalogPhotoAssistant
              onApply={(value) => {
                if (value.name) setName(value.name);
                if (value.reference) setReference(value.reference);
                if (value.description) setDescription(value.description);
                if (value.shortDescription) setShortDescription(value.shortDescription);
                const brandId = matchingCatalogReference(value.brand, refs.data?.brands ?? []);
                if (brandId) setBrand(brandId);
                const categoryId = matchingCatalogReference(
                  value.category,
                  refs.data?.categories ?? [],
                );
                if (categoryId) {
                  setCategory(categoryId);
                  setMatrixValues({});
                }
                setPhotoAttributes(suggestedCatalogAttributes(value));
              }}
            />
            <label>
              Nome
              <TextInput value={name} onChange={(e) => setName(e.target.value)} autoFocus />
            </label>
            <label>
              Modelo / referência
              <TextInput value={reference} onChange={(e) => setReference(e.target.value)} />
            </label>
            <label>
              Descrição curta
              <TextInput
                value={shortDescription}
                maxLength={320}
                onChange={(e) => setShortDescription(e.target.value)}
              />
            </label>
            <label>
              Descrição
              <textarea
                className="mt-1 min-h-28 w-full rounded-xl border border-border bg-background p-3"
                value={description}
                maxLength={8000}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
            {Object.keys(photoAttributes).length > 0 && (
              <fieldset className="space-y-2">
                <legend className="text-sm font-semibold">
                  Atributos sugeridos — confira antes de salvar
                </legend>
                {Object.entries(photoAttributes).map(([code, value]) => (
                  <label key={code} className="block text-sm">
                    {code}
                    <TextInput
                      value={value}
                      maxLength={160}
                      onChange={(e) =>
                        setPhotoAttributes((current) => ({ ...current, [code]: e.target.value }))
                      }
                    />
                  </label>
                ))}
              </fieldset>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5 text-sm">
                <span className="text-xs font-semibold text-foreground/80">Categoria</span>
                <CatalogReferencePicker
                  kind="category"
                  items={groceryCategories(refs.data?.categories ?? [], category)}
                  defaultParentId={
                    refs.data?.categories.find((item) => item.slug === "supermercado")?.id
                  }
                  value={category}
                  onChange={(id) => {
                    setCategory(id);
                    setMatrixValues({});
                  }}
                />
              </div>
              <div className="grid gap-1.5 text-sm">
                <span className="text-xs font-semibold text-foreground/80">Marca</span>
                <CatalogReferencePicker
                  kind="brand"
                  items={refs.data?.brands ?? []}
                  value={brand}
                  onChange={setBrand}
                />
              </div>
            </div>
          </div>
        )}
        {step === 1 && (
          <div className="grid gap-4">
            <p className="text-sm text-muted-foreground">
              A matriz usa somente os atributos configurados nesta categoria para gerar variantes.
            </p>
            {!category ? (
              <p className="rounded-xl bg-secondary p-3 text-sm">
                Selecione uma categoria para configurar a matriz.
              </p>
            ) : matrixAttributes.isLoading ? (
              <p className="text-sm text-muted-foreground">Carregando atributos da categoria...</p>
            ) : matrixAttributes.error ? (
              <p className="rounded-xl bg-danger-soft p-3 text-sm text-danger">
                Não foi possível carregar os atributos de variante.
              </p>
            ) : !matrixAttributes.data?.length ? (
              <p className="rounded-xl bg-secondary p-3 text-sm">
                Esta categoria não possui atributos que geram variante. Será criado um SKU base.
              </p>
            ) : (
              <div className="grid gap-3">
                {matrixAttributes.data.map((attribute) => {
                  const options = readCategoryAttributeOptions(attribute.options);
                  const selected = matrixValues[attribute.code] ?? [];
                  return (
                    <fieldset
                      key={attribute.id}
                      className="grid gap-2 rounded-xl bg-secondary/60 p-3"
                    >
                      <legend className="px-1 text-sm font-semibold">{attribute.name}</legend>
                      {options.length ? (
                        <div className="flex flex-wrap gap-2">
                          {options.map((option) => (
                            <button
                              key={option}
                              type="button"
                              onClick={() => toggleValue(attribute.code, option)}
                              className={
                                selected.includes(option)
                                  ? "rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground"
                                  : "rounded-lg border border-border bg-surface-elevated px-3 py-2 text-sm font-semibold hover:border-primary/40"
                              }
                            >
                              {option}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <TextInput
                          value={selected.join(", ")}
                          onChange={(e) =>
                            setMatrixValues((current) => ({
                              ...current,
                              [attribute.code]: normalizeVariantValues(e.target.value.split(",")),
                            }))
                          }
                          placeholder="Valores separados por vírgula"
                        />
                      )}
                    </fieldset>
                  );
                })}
              </div>
            )}
            <div
              className={
                matrix.exceedsLimit
                  ? "rounded-xl bg-danger-soft p-3 text-sm text-danger"
                  : "rounded-xl bg-secondary p-3 text-sm"
              }
            >
              {matrix.exceedsLimit
                ? `${matrix.count} combinações solicitadas. O limite operacional é ${MAX_VARIANT_COMBINATIONS}.`
                : `${matrix.count} variante(s) serão geradas.`}
            </div>
            {!matrix.exceedsLimit && matrix.variants.length > 0 && (
              <div className="max-h-32 overflow-auto rounded-xl border border-border-subtle bg-surface-elevated p-3 text-sm">
                {matrix.variants.map(variantLabel).join(" · ")}
              </div>
            )}
          </div>
        )}
        {step === 2 && (
          <div className="space-y-3 text-sm">
            <p>
              <b>{name}</b> · {matrix.count} variante(s)
            </p>
            <p>
              SKU BemMais e código interno serão gerados de forma única pelo mecanismo existente.
              GTIN/EAN oficial permanecerá vazio até ser informado posteriormente.
            </p>
            <p className="rounded-lg bg-warning-soft p-3 text-warning">
              Produto será salvo como rascunho. Mídias podem ser adicionadas no Product 360.
            </p>
          </div>
        )}
        <footer className="mt-6 flex justify-between">
          <Btn variant="outline" disabled={!step} onClick={() => setStep(step - 1)}>
            Voltar
          </Btn>
          {step < finalStep ? (
            <Btn onClick={() => setStep(step + 1)}>Continuar</Btn>
          ) : (
            <Btn
              onClick={() => void checkPossibleDuplicates()}
              disabled={save.isPending || isCheckingDuplicates || !canPersistMatrix}
            >
              {save.isPending
                ? "Salvando…"
                : isCheckingDuplicates
                  ? "Verificando…"
                  : "Criar produto"}
            </Btn>
          )}
        </footer>
        {save.error && <p className="mt-3 text-sm text-danger">{save.error.message}</p>}
        {duplicateCheckError && <p className="mt-3 text-sm text-danger">{duplicateCheckError}</p>}
        {duplicateCandidates && (
          <section className="mt-5 rounded-xl border border-warning/30 bg-warning-soft/50 p-4">
            <p className="text-sm font-semibold text-warning">
              Encontramos produtos que podem representar este mesmo item.
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Revise os candidatos. A criação continua disponível quando não for a mesma identidade
              de produto.
            </p>
            <div className="mt-3 grid gap-3">
              {duplicateCandidates.map((candidate) => (
                <article
                  key={candidate.id}
                  className="flex flex-wrap items-center gap-3 rounded-lg border border-border-subtle bg-surface-elevated p-3"
                >
                  {candidate.imageUrl ? (
                    <img
                      src={candidate.imageUrl}
                      alt=""
                      className="h-14 w-14 rounded-lg object-cover"
                    />
                  ) : (
                    <div className="grid h-14 w-14 place-items-center rounded-lg bg-secondary text-[10px] text-muted-foreground">
                      Sem imagem
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold">{candidate.name}</p>
                      <Badge value={candidate.status} />
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {[candidate.brand_name, candidate.reference, candidate.category_name]
                        .filter(Boolean)
                        .join(" · ") || "Sem marca, referência ou categoria"}
                    </p>
                    <p className="mt-1 text-xs font-medium text-warning">
                      {duplicateCandidateSummary(duplicateInput(), candidate)}
                      {candidate.matching_gtin ? ` · GTIN/EAN ${candidate.matching_gtin}` : ""}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Link to="/admin/produtos/$productId" params={{ productId: candidate.id }}>
                      <Btn variant="outline">Abrir existente</Btn>
                    </Link>
                    <Link
                      to="/admin/produtos/$productId"
                      params={{ productId: candidate.id }}
                      onClick={onClose}
                    >
                      <Btn variant="outline">Usar existente</Btn>
                    </Link>
                  </div>
                </article>
              ))}
            </div>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <Btn variant="outline" onClick={() => setDuplicateCandidates(null)}>
                Revisar dados
              </Btn>
              <Btn
                onClick={() => {
                  if (canContinueProductCreation()) {
                    setDuplicateCandidates(null);
                    save.mutate();
                  }
                }}
                disabled={save.isPending}
              >
                Continuar criando
              </Btn>
            </div>
          </section>
        )}
      </section>
    </div>
  );
}
