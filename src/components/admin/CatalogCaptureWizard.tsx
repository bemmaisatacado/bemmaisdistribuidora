import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, ChevronLeft, Plus, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Btn, TextInput } from "./ui";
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
type Row = { id: string; cor: string; tamanho: string; quantity: string };
type Candidate = { imageUrl: string; sourceUrl: string; caption: string; token: string };
const titles = [
  "Vamos identificar o produto?",
  "Qual é o nome?",
  "A descrição está boa?",
  "Marca e categoria",
  "Quais cores e tamanhos?",
  "Quanto tem no estoque?",
  "Vamos buscar a foto do produto?",
  "Tudo certo para salvar?",
];
const row = (): Row => ({ id: crypto.randomUUID(), cor: "", tamanho: "", quantity: "" });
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
  } | null>(null);
  const [descriptionApproved, setDescriptionApproved] = useState(true);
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
          ...(r.cor.trim() ? { cor: r.cor.trim() } : {}),
          ...(r.tamanho.trim() ? { tamanho: r.tamanho.trim() } : {}),
        },
        quantity: captureQuantity(r.quantity),
      })),
    });
  }
  const identity = JSON.stringify([name, reference, brand, rows.map((r) => r.cor)]);
  useEffect(() => {
    setSelected(null);
    setApproved(false);
    setCandidates(null);
  }, [identity]);
  function changeRow(id: string, field: "cor" | "tamanho" | "quantity", value: string) {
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
          : "Confira o nome e não repita a mesma cor e numeração. Quantidades devem ser inteiras e positivas ou zero.",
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
              : "Rápido e sem preço. Preencha o que sabe e pule o restante."}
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
                  ? saved.stockQuantity + " unidades de estoque físico da BemMais registradas."
                  : "Sem entrada de estoque. Quantidades não informadas continuam pendentes."}
              </p>
              {saved.imagePending && (
                <p className="text-sm text-warning">
                  Foto oficial pendente. A foto de identificação não foi salva como imagem do
                  produto.
                </p>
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
              {step === 0 && (
                <CatalogPhotoAssistant
                  onApply={(value) => {
                    if (value.name) setName(value.name);
                    setDescription(value.description ?? "");
                    setShort(value.shortDescription ?? "");
                    setReference(value.reference ?? "");
                    setBrand(matchingCatalogReference(value.brand, refs.data?.brands ?? []) ?? "");
                    setCategory(
                      matchingCatalogReference(value.category, refs.data?.categories ?? []) ?? "",
                    );
                    const attrs = suggestedCatalogAttributes(value);
                    const { cor, tamanho, ...rest } = attrs;
                    setAttributes(rest);
                    setRows([{ ...row(), cor: cor ?? "", tamanho: tamanho ?? "" }]);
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
                    placeholder="Ex.: Tênis branco de cadarço"
                  />
                  <span className="mt-3 block text-sm font-normal text-muted-foreground">
                    Confira o modelo. A IA não confirma marca ou autenticidade.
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
                      items={refs.data?.categories ?? []}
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
                <div className="space-y-4">
                  <p className="text-sm text-muted-foreground">
                    Uma linha para cada cor e numeração. Se não souber, deixe em branco. Não há
                    grade ou saldo presumido.
                  </p>
                  {rows.map((r, i) => (
                    <div className="grid grid-cols-[1fr_5rem_auto] items-end gap-2" key={r.id}>
                      <label className="min-w-0 text-sm">
                        Cor {i + 1}
                        <TextInput
                          className={fieldClass}
                          value={r.cor}
                          maxLength={160}
                          onChange={(e) => changeRow(r.id, "cor", e.target.value)}
                        />
                      </label>
                      <label className="text-sm">
                        Tamanho
                        <TextInput
                          className={fieldClass}
                          value={r.tamanho}
                          maxLength={160}
                          onChange={(e) => changeRow(r.id, "tamanho", e.target.value)}
                        />
                      </label>
                      <button
                        type="button"
                        className="grid h-12 w-9 place-items-center text-danger disabled:opacity-30"
                        disabled={rows.length === 1}
                        aria-label={"Remover variação " + (i + 1)}
                        onClick={() => setRows((current) => current.filter((v) => v.id !== r.id))}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                  <Btn
                    variant="outline"
                    className="min-h-12 w-full"
                    disabled={rows.length >= 40}
                    onClick={() => setRows((current) => [...current, row()])}
                  >
                    <Plus className="mr-2 h-4 w-4" />
                    Adicionar cor / tamanho
                  </Btn>
                </div>
              )}
              {step === 5 && (
                <div className="space-y-4">
                  <p className="text-sm">
                    <strong>Estoque físico da BemMais.</strong> Informe apenas o que contou agora.
                    Para calçados, uma unidade é um par. Sem quantidade, nenhuma entrada será feita.
                  </p>
                  {rows.map((r, i) => (
                    <label className="block" key={r.id}>
                      {[r.cor, r.tamanho].filter(Boolean).join(" · ") || "Variação " + (i + 1)}
                      <TextInput
                        className={fieldClass}
                        inputMode="numeric"
                        pattern="[0-9]*"
                        value={r.quantity}
                        onChange={(e) => changeRow(r.id, "quantity", e.target.value)}
                        placeholder="Quantidade ou deixe em branco"
                      />
                    </label>
                  ))}
                  <p className="text-sm text-muted-foreground">
                    Não há preço nem financeiro aqui. A entrada só acontece ao salvar tudo.
                  </p>
                </div>
              )}
              {step === 6 && (
                <div className="space-y-4">
                  <p className="text-sm">
                    Buscamos outra foto na web. Confirme modelo e cor antes de usar. Sua captura
                    nunca será a foto oficial.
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
                      <label className="flex min-h-12 items-start gap-3 text-sm">
                        <input
                          className="mt-1"
                          type="checkbox"
                          checked={approved}
                          onChange={(e) => setApproved(e.target.checked)}
                        />
                        Confirmei modelo e cor e tenho autorização para usar esta foto no catálogo.
                      </label>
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
                      <p
                        className="flex justify-between gap-4 border-b border-border-subtle py-2 text-sm"
                        key={r.id}
                      >
                        <span className="break-words">
                          {[r.cor, r.tamanho].filter(Boolean).join(" · ") || "Variação " + (i + 1)}
                        </span>
                        <strong className="shrink-0">
                          {r.quantity.trim() ? r.quantity + " un." : "Sem contagem"}
                        </strong>
                      </p>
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
                  if (step === 6) {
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
