import {
  groceryUnits,
  groceryCategories,
  groceryUnitSuggestion,
  type GroceryUnit,
} from "@/lib/smartscan/grocery-capture";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, ChevronLeft, Plus, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Btn, TextInput } from "./ui";
import { CatalogInstall } from "./CatalogInstall";
import { CatalogPhotoAssistant } from "./CatalogPhotoAssistant";
import { CatalogReferencePicker } from "./CatalogReferencePicker";
import { useCatalogRefs } from "@/lib/admin/queries";
import {
  matchingCatalogReference,
  suggestedCatalogAttributes,
} from "@/lib/smartscan/catalog-photo";
import {
  capturePayload,
  captureQuantity,
  type CapturePayload,
} from "@/lib/smartscan/catalog-capture";
import {
  searchCaptureImages,
  previewCaptureImage,
  saveCatalogCapture,
} from "@/lib/smartscan/catalog-capture.functions";
type Row = {
  id: string;
  variacao: string;
  conteudo: string;
  quantity: string;
  unitCode: GroceryUnit | "";
  unitsPerPackage: string;
  barcode: string;
  lotCode: string;
  expiresAt: string;
};
type Candidate = { imageUrl: string; sourceUrl: string; caption: string; token: string };
const titles = [
  "Vamos identificar o produto?",
  "Qual é o nome?",
  "A descrição está boa?",
  "Marca e categoria",
  "Qual é a apresentação?",
  "Quanto tem no estoque?",
  "Vamos buscar a foto do produto?",
  "Tudo certo para salvar?",
];
const row = (): Row => ({
  id: crypto.randomUUID(),
  variacao: "",
  conteudo: "",
  quantity: "",
  unitCode: "",
  unitsPerPackage: "",
  barcode: "",
  lotCode: "",
  expiresAt: "",
});
export function CatalogCaptureWizard({ onClose }: { onClose: () => void }) {
  const refs = useCatalogRefs(),
    cache = useQueryClient();
  const [step, setStep] = useState(0),
    [key, setKey] = useState(() => crypto.randomUUID());
  const [name, setName] = useState(""),
    [description, setDescription] = useState(""),
    [short, setShort] = useState(""),
    [reference, setReference] = useState(""),
    [brand, setBrand] = useState(""),
    [category, setCategory] = useState("");
  const [attributes, setAttributes] = useState<Record<string, string>>({}),
    [rows, setRows] = useState<Row[]>(() => [row()]);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [selected, setSelected] = useState<{
      token: string;
      dataUrl: string;
      sourceUrl: string;
    } | null>(null),
    [approved, setApproved] = useState(false);
  const [saved, setSaved] = useState<{
    productId: string;
    stockQuantity: number;
    imagePending: boolean;
    mediaError?: string | null;
  } | null>(null);
  const [descriptionApproved, setDescriptionApproved] = useState(true);
  const [brandHint, setBrandHint] = useState("");
  const categories = groceryCategories(refs.data?.categories ?? []);
  function product(): CapturePayload {
    return capturePayload.parse({
      name,
      description: descriptionApproved ? description : "",
      shortDescription: descriptionApproved ? short : "",
      reference,
      brandId: brand || null,
      categoryId: category || null,
      variants: rows.map((r) => ({
        attributes: {
          ...attributes,
          ...(r.variacao.trim() ? { variacao: r.variacao.trim() } : {}),
          ...(r.unitCode ? { embalagem: r.unitCode } : {}),
          ...(r.unitsPerPackage.trim() ? { unidades_por_embalagem: r.unitsPerPackage.trim() } : {}),
          ...(r.conteudo.trim() ? { conteudo: r.conteudo.trim() } : {}),
        },
        quantity: captureQuantity(r.quantity),
        unitCode: r.unitCode || null,
        unitsPerPackage: captureQuantity(r.unitsPerPackage),
        barcode: r.barcode.trim() || null,
        lotCode: r.lotCode.trim() || null,
        expiresAt: r.expiresAt || null,
      })),
    });
  }
  const identity = JSON.stringify([
    name,
    reference,
    brand,
    rows.map((r) => [r.variacao, r.conteudo, r.unitCode, r.unitsPerPackage, r.barcode]),
  ]);
  useEffect(() => {
    setSelected(null);
    setApproved(false);
    setCandidates(null);
  }, [identity]);
  function changeRow(id: string, field: Exclude<keyof Row, "id">, value: string) {
    setRows((current) => current.map((r) => (r.id === id ? { ...r, [field]: value } : r)));
  }
  function next() {
    setError("");
    try {
      if (step > 0) product();
      setStep((current) => Math.min(7, current + 1));
    } catch (e) {
      setError(
        e instanceof Error && e.message.startsWith("Informe")
          ? e.message
          : "Confira nome, apresentação, código de barras, contagem e validade. Você pode apagar ou pular os campos opcionais.",
      );
    }
  }
  async function search() {
    setBusy(true);
    setError("");
    try {
      setCandidates(await searchCaptureImages({ data: product() }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Busca indisponível. Você pode pular.");
    } finally {
      setBusy(false);
    }
  }
  async function choose(candidate: Candidate) {
    setBusy(true);
    setError("");
    setApproved(false);
    try {
      setSelected(
        await previewCaptureImage({ data: { product: product(), token: candidate.token } }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Imagem indisponível.");
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const value = product();
      const result = await saveCatalogCapture({
        data: {
          idempotencyKey: key,
          product: value,
          imageToken: selected?.token ?? null,
          imageApproved: approved,
        },
      });
      setSaved(result);
      await cache.invalidateQueries({ queryKey: ["catalog-central"] });
      await cache.invalidateQueries({ queryKey: ["catalog-metrics"] });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível salvar. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }
  function reset() {
    setStep(0);
    setKey(crypto.randomUUID());
    setName("");
    setDescription("");
    setShort("");
    setReference("");
    setBrand("");
    setBrandHint("");
    setCategory("");
    setAttributes({});
    setRows([row()]);
    setSelected(null);
    setCandidates(null);
    setApproved(false);
    setDescriptionApproved(true);
    setSaved(null);
    setError("");
  }
  const fieldClass = "mt-2 min-h-12 w-full text-base";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        className="flex h-[100dvh] max-h-[100dvh] w-full max-w-xl flex-col gap-0 overflow-hidden rounded-none border-0 bg-surface-elevated p-0 sm:h-auto sm:max-h-[92dvh] sm:rounded-2xl"
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <header className="shrink-0 border-b border-border-subtle px-5 pb-4 pt-6 pr-12">
          <p className="mb-2 text-xs font-bold uppercase tracking-widest text-primary">
            Cadastro por foto · {saved ? "Concluído" : step + 1 + " de 8"}
          </p>
          <DialogTitle className="text-xl leading-snug">
            {saved ? "Produto cadastrado!" : titles[step]}
          </DialogTitle>
          <DialogDescription className="mt-2 text-sm">
            {saved
              ? "Cadastro em rascunho, pronto para continuar em Produtos."
              : "Fotografe, confira as sugestões e salve. O que não souber, pode pular."}
          </DialogDescription>
          {!saved && (
            <div className="mt-4 h-1 overflow-hidden rounded-full bg-secondary" aria-hidden>
              <div className="h-full bg-primary" style={{ width: ((step + 1) / 8) * 100 + "%" }} />
            </div>
          )}
        </header>
        <div
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5"
          key={saved ? "saved" : step}
        >
          {saved ? (
            <div className="space-y-5">
              <Check className="h-12 w-12 text-success" />
              <p className="font-semibold">{name}</p>
              <p>
                {saved.stockQuantity > 0
                  ? saved.stockQuantity +
                    " embalagens/unidades registradas no estoque físico da BemMais."
                  : "Sem entrada de estoque. Quantidades não informadas continuam pendentes."}
              </p>
              {!saved.imagePending && (
                <p role="status" className="text-sm text-success">
                  Foto salva na aba Mídia do produto.
                </p>
              )}
              {saved.imagePending && (
                <p className="text-sm text-warning">
                  {saved.mediaError ??
                    "Foto oficial pendente. Nenhuma foto de identificação foi usada como imagem do produto."}
                </p>
              )}
              {saved.imagePending && selected && approved && (
                <Btn className="min-h-12 w-full" disabled={busy} onClick={() => void save()}>
                  {busy ? "Salvando foto…" : "Tentar salvar a foto novamente"}
                </Btn>
              )}
              <Btn className="min-h-12 w-full" onClick={reset}>
                Cadastrar próximo produto
              </Btn>
              <Btn variant="outline" className="min-h-12 w-full" onClick={onClose}>
                OK, voltar ao catálogo
              </Btn>
            </div>
          ) : (
            <>
              {step === 0 && <CatalogInstall />}
              {step === 0 && (
                <CatalogPhotoAssistant
                  onApply={(value) => {
                    if (value.name) setName(value.name);
                    setDescription(value.description ?? "");
                    setShort(value.shortDescription ?? "");
                    setReference(value.reference ?? "");
                    setBrand(matchingCatalogReference(value.brand, refs.data?.brands ?? []) ?? "");
                    setBrandHint(value.brand ?? "");
                    setCategory(
                      matchingCatalogReference(
                        value.category,
                        groceryCategories(refs.data?.categories ?? []),
                      ) ?? "",
                    );
                    const attrs = suggestedCatalogAttributes(value);
                    const { variacao, conteudo, embalagem, cor, tamanho, ...rest } = attrs;
                    void cor;
                    void tamanho;
                    void embalagem;
                    for (const key of [
                      "gtin",
                      "barcode",
                      "lote",
                      "validade",
                      "quantidade",
                      "estoque",
                      "unidades_por_embalagem",
                    ])
                      delete rest[key];
                    setAttributes(rest);
                    setRows([
                      {
                        ...row(),
                        variacao: variacao ?? "",
                        conteudo: conteudo ?? "",
                        unitCode: groceryUnitSuggestion(embalagem),
                        barcode: value.barcode ?? "",
                        lotCode: value.lotCode ?? "",
                        expiresAt: value.expiresAt ?? "",
                      },
                    ]);
                    setStep(1);
                  }}
                />
              )}
              {step === 1 && (
                <label className="block font-medium">
                  Nome do produto <span className="text-primary">*</span>
                  <TextInput
                    className={fieldClass}
                    autoFocus
                    value={name}
                    maxLength={180}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ex.: Café torrado 500 g"
                  />
                  <span className="mt-3 block text-sm font-normal text-muted-foreground">
                    Confira produto, marca e conteúdo. A IA só faz sugestões.
                  </span>
                </label>
              )}
              {step === 2 && (
                <div className="space-y-4">
                  <label className="block">
                    Descrição sugerida
                    <textarea
                      className="mt-2 min-h-40 w-full rounded-xl border border-border-subtle bg-canvas p-3 text-base"
                      value={description}
                      maxLength={8000}
                      onChange={(e) => setDescription(e.target.value)}
                    />
                  </label>
                  <label className="flex min-h-12 items-center gap-3">
                    <input
                      type="checkbox"
                      checked={descriptionApproved}
                      onChange={(e) => setDescriptionApproved(e.target.checked)}
                    />
                    Usar esta descrição
                  </label>
                  <p className="text-sm text-muted-foreground">
                    Pode pular. Você completa depois em Produtos.
                  </p>
                </div>
              )}
              {step === 3 && (
                <div className="space-y-5">
                  <details className="rounded-xl bg-secondary p-4">
                    <summary className="min-h-11 cursor-pointer font-medium">
                      Marca:{" "}
                      {refs.data?.brands.find((b) => b.id === brand)?.name ?? "não informada"}
                      <span className="ml-2 text-sm text-primary">Escolher / alterar</span>
                    </summary>
                    <CatalogReferencePicker
                      kind="brand"
                      initialQuery={brandHint}
                      items={refs.data?.brands ?? []}
                      value={brand}
                      onChange={setBrand}
                    />
                  </details>
                  <details className="rounded-xl bg-secondary p-4">
                    <summary className="min-h-11 cursor-pointer font-medium">
                      Categoria:{" "}
                      {refs.data?.categories.find((c) => c.id === category)?.name ??
                        "não informada"}
                      <span className="ml-2 text-sm text-primary">Escolher / alterar</span>
                    </summary>
                    <CatalogReferencePicker
                      kind="category"
                      items={categories}
                      defaultParentId={categories.find((c) => c.slug === "supermercado")?.id}
                      value={category}
                      onChange={setCategory}
                    />
                  </details>
                  <label className="block">
                    Modelo / referência
                    <TextInput
                      className={fieldClass}
                      value={reference}
                      maxLength={180}
                      onChange={(e) => setReference(e.target.value)}
                      placeholder="Se souber"
                    />
                  </label>
                  {refs.isError && (
                    <p role="alert">
                      Não foi possível carregar marcas e categorias. Você pode pular.
                    </p>
                  )}
                </div>
              )}
              {step === 4 && (
                <div className="space-y-5">
                  <p className="text-sm text-muted-foreground">
                    Cada apresentação é um SKU: por exemplo, café 500 g em pacote. Não inventamos
                    conteúdo ou quantidade da embalagem.
                  </p>
                  {rows.map((r, i) => (
                    <section key={r.id} className="space-y-4 rounded-xl bg-secondary p-4">
                      <div className="flex items-center justify-between">
                        <strong>Apresentação {i + 1}</strong>
                        <button
                          type="button"
                          className="grid h-11 w-11 place-items-center text-danger disabled:opacity-30"
                          disabled={rows.length === 1}
                          aria-label={"Remover variação " + (i + 1)}
                          onClick={() => setRows((current) => current.filter((v) => v.id !== r.id))}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                      <label className="block text-sm">
                        Como será contado?
                        <select
                          className="mt-2 min-h-12 w-full rounded-xl border border-border-subtle bg-surface-elevated px-3 text-base"
                          value={r.unitCode}
                          onChange={(e) => {
                            changeRow(r.id, "unitCode", e.target.value);
                            if (e.target.value === "unit" || !e.target.value)
                              changeRow(r.id, "unitsPerPackage", "");
                          }}
                        >
                          <option value="">Informar depois</option>
                          {Object.entries(groceryUnits).map(([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="block text-sm">
                        Conteúdo / peso / volume (opcional)
                        <TextInput
                          className={fieldClass}
                          placeholder="Ex.: 500 g, 1 L, 12 × 350 ml"
                          value={r.conteudo}
                          maxLength={160}
                          onChange={(e) => changeRow(r.id, "conteudo", e.target.value)}
                        />
                      </label>
                      <label className="block text-sm">
                        Sabor, fragrância ou versão (opcional)
                        <TextInput
                          className={fieldClass}
                          value={r.variacao}
                          maxLength={160}
                          onChange={(e) => changeRow(r.id, "variacao", e.target.value)}
                        />
                      </label>
                      {r.unitCode && r.unitCode !== "unit" && (
                        <label className="block text-sm">
                          Quantas unidades nesta embalagem? (opcional)
                          <TextInput
                            className={fieldClass}
                            inputMode="numeric"
                            value={r.unitsPerPackage}
                            onChange={(e) => changeRow(r.id, "unitsPerPackage", e.target.value)}
                            placeholder="Somente se souber"
                          />
                          <span className="mt-1 block text-xs text-muted-foreground">
                            Informativo. Não multiplicamos o estoque automaticamente.
                          </span>
                        </label>
                      )}
                      <details>
                        <summary className="min-h-11 cursor-pointer text-sm font-medium">
                          Código de barras (opcional)
                        </summary>
                        <label className="block text-sm">
                          EAN / GTIN da apresentação
                          <TextInput
                            className={fieldClass}
                            inputMode="numeric"
                            maxLength={14}
                            value={r.barcode}
                            onChange={(e) => changeRow(r.id, "barcode", e.target.value)}
                            placeholder="Digite os números da embalagem"
                          />
                        </label>
                      </details>
                    </section>
                  ))}
                  <Btn
                    variant="outline"
                    className="min-h-12 w-full"
                    disabled={rows.length >= 40}
                    onClick={() => setRows((current) => [...current, row()])}
                  >
                    <Plus className="mr-2 h-4 w-4" />
                    Adicionar apresentação
                  </Btn>
                </div>
              )}
              {step === 5 && (
                <div className="space-y-5">
                  <p className="text-sm">
                    <strong>Estoque físico da BemMais.</strong> Conte na apresentação escolhida: 3
                    caixas são 3 caixas, sem conversão automática. Se não souber, pule.
                  </p>
                  {rows.map((r, i) => (
                    <section key={r.id} className="space-y-3 rounded-xl bg-secondary p-4">
                      <strong className="block">
                        {[r.variacao, r.conteudo].filter(Boolean).join(" · ") ||
                          "Apresentação " + (i + 1)}
                      </strong>
                      <label className="block text-sm">
                        Quantidade{" "}
                        {r.unitCode
                          ? "× " + groceryUnits[r.unitCode]
                          : "(escolha a apresentação na etapa anterior)"}
                        <TextInput
                          className={fieldClass}
                          disabled={!r.unitCode}
                          inputMode="numeric"
                          value={r.quantity}
                          onChange={(e) => changeRow(r.id, "quantity", e.target.value)}
                          placeholder="Contagem ou deixe em branco"
                        />
                      </label>
                      <details>
                        <summary className="min-h-11 cursor-pointer text-sm font-medium">
                          Lote e validade (opcionais)
                        </summary>
                        <label className="mb-3 block text-sm">
                          Lote
                          <TextInput
                            className={fieldClass}
                            maxLength={80}
                            value={r.lotCode}
                            onChange={(e) => changeRow(r.id, "lotCode", e.target.value)}
                            placeholder="Como está impresso na embalagem"
                          />
                        </label>
                        <label className="block text-sm">
                          Validade
                          <TextInput
                            className={fieldClass}
                            type="date"
                            value={r.expiresAt}
                            onChange={(e) => changeRow(r.id, "expiresAt", e.target.value)}
                          />
                        </label>
                        <p className="mt-2 text-xs text-muted-foreground">
                          Um lote inicial por apresentação neste cadastro. Não presumimos datas nem
                          criamos lote fictício.
                        </p>
                      </details>
                    </section>
                  ))}
                  <p className="text-sm text-muted-foreground">
                    Sem financeiro. A entrada só acontece ao salvar tudo.
                  </p>
                </div>
              )}
              {step === 6 && (
                <div className="space-y-4">
                  <p className="text-sm">
                    Buscamos outra foto na web. Confirme produto, embalagem e conteúdo antes de
                    usar. Sua captura nunca será a foto oficial.
                  </p>
                  <Btn className="min-h-12 w-full" disabled={busy} onClick={() => void search()}>
                    {busy ? "Buscando / carregando…" : "Buscar fotos do produto"}
                  </Btn>
                  {candidates?.length === 0 && (
                    <p>Nenhuma foto compatível retornou. Pule para deixar a imagem pendente.</p>
                  )}
                  <div className="grid grid-cols-2 gap-3">
                    {candidates?.map((c) => (
                      <button
                        type="button"
                        disabled={busy}
                        className="overflow-hidden rounded-xl border border-border-subtle p-2 text-left text-xs focus-visible:ring-2 focus-visible:ring-primary"
                        key={c.token}
                        onClick={() => void choose(c)}
                      >
                        <img
                          src={c.imageUrl}
                          alt={c.caption}
                          referrerPolicy="no-referrer"
                          className="h-28 w-full object-contain"
                          loading="lazy"
                        />
                        <span className="mt-2 block break-words">
                          {new URL(c.sourceUrl).hostname}
                        </span>
                        <span className="mt-1 block font-semibold">Conferir esta foto</span>
                      </button>
                    ))}
                  </div>
                  {selected && (
                    <div className="space-y-3">
                      <img
                        src={selected.dataUrl}
                        alt="Foto encontrada para revisão"
                        className="mx-auto max-h-52 max-w-full object-contain"
                      />
                      <a
                        className="text-sm underline"
                        href={selected.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Ver página de origem
                      </a>
                      <p className="text-sm">
                        Ao usar esta foto, você confirma que ela corresponde ao produto, embalagem e
                        conteúdo e que tem autorização para usá-la no catálogo.
                      </p>
                      <Btn
                        className="min-h-12 w-full"
                        disabled={busy}
                        onClick={() => {
                          setApproved(true);
                          setStep(7);
                        }}
                      >
                        Usar esta foto no produto
                      </Btn>
                    </div>
                  )}
                </div>
              )}
              {step === 7 && (
                <div className="space-y-4">
                  <p className="text-lg font-semibold break-words">{name}</p>
                  <p className="text-sm">
                    {refs.data?.brands.find((b) => b.id === brand)?.name ?? "Marca pendente"} ·{" "}
                    {refs.data?.categories.find((c) => c.id === category)?.name ??
                      "Categoria pendente"}
                  </p>
                  <p className="text-sm">
                    {descriptionApproved && description
                      ? "Descrição revisada"
                      : "Descrição pendente"}
                  </p>
                  <div className="space-y-2">
                    {rows.map((r, i) => (
                      <div
                        className="space-y-2 border-b border-border-subtle py-3 text-sm"
                        key={r.id}
                      >
                        <div className="flex justify-between gap-3">
                          <span className="min-w-0 break-words">
                            {[r.unitCode ? groceryUnits[r.unitCode] : "", r.variacao, r.conteudo]
                              .filter(Boolean)
                              .join(" · ") || "Apresentação " + (i + 1)}
                          </span>
                          <strong className="shrink-0">
                            {r.quantity.trim()
                              ? r.quantity +
                                " × " +
                                (r.unitCode ? groceryUnits[r.unitCode] : "Apresentação")
                              : "Sem contagem"}
                          </strong>
                        </div>
                        {r.unitsPerPackage && (
                          <p>
                            {r.unitsPerPackage} unidades por embalagem · sem conversão automática
                          </p>
                        )}
                        <p className="break-words text-muted-foreground">
                          {r.barcode ? "Código: " + r.barcode : "Código de barras pendente"}
                        </p>
                        <p className="break-words text-muted-foreground">
                          {r.lotCode ? "Lote: " + r.lotCode : "Lote não informado"} ·{" "}
                          {r.expiresAt
                            ? "Validade: " + r.expiresAt.split("-").reverse().join("/")
                            : "Validade não informada"}
                        </p>
                      </div>
                    ))}
                  </div>
                  <p className="text-sm">
                    {selected && approved
                      ? "Foto encontrada e confirmada"
                      : "Sem foto oficial. A captura não será usada."}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    Salvar cria o rascunho e registra somente as quantidades positivas no estoque da
                    BemMais. Confira a contagem para não duplicar entradas.
                  </p>
                </div>
              )}
            </>
          )}
          {error && (
            <p role="alert" className="mt-4 text-sm text-danger">
              {error}
            </p>
          )}
        </div>
        {!saved && (
          <footer className="shrink-0 space-y-2 border-t border-border-subtle bg-surface-elevated px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
            <div className="flex gap-2">
              {step > 0 && (
                <Btn
                  variant="outline"
                  className="min-h-12"
                  disabled={busy}
                  onClick={() => {
                    setError("");
                    setStep((s) => s - 1);
                  }}
                >
                  <ChevronLeft className="h-4 w-4" />
                  <span className="sr-only">Voltar</span>
                </Btn>
              )}
              <Btn
                className="min-h-12 flex-1"
                disabled={
                  busy ||
                  (step === 1 && name.trim().length < 2) ||
                  (step === 6 && selected !== null && !approved)
                }
                onClick={() => (step === 7 ? void save() : next())}
              >
                {busy
                  ? "Aguarde…"
                  : step === 7
                    ? "Salvar tudo e concluir"
                    : step === 0
                      ? "Continuar sem IA"
                      : "Próximo"}
              </Btn>
            </div>
            {step > 1 && step < 7 && (
              <button
                type="button"
                disabled={busy}
                className="min-h-11 w-full text-sm font-medium text-muted-foreground underline"
                onClick={() => {
                  if (step === 2) {
                    setDescriptionApproved(false);
                  }
                  if (step === 3) {
                    setBrand("");
                    setCategory("");
                    setReference("");
                  }
                  if (step === 4) {
                    setRows([row()]);
                  }
                  if (step === 5) {
                    setRows((current) => current.map((r) => ({ ...r, quantity: "" })));
                  }
                  if (step === 6 && !approved) {
                    setSelected(null);
                    setApproved(false);
                  }
                  setError("");
                  setStep((s) => s + 1);
                }}
              >
                Pular por enquanto
              </button>
            )}
          </footer>
        )}
      </DialogContent>
    </Dialog>
  );
}
