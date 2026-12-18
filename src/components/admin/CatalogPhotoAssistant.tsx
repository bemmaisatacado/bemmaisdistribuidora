import { useEffect, useMemo, useState } from "react";
import { Btn } from "./ui";
import { suggestCatalogPhoto } from "@/lib/smartscan/catalog-photo.functions";
import {
  catalogPhotoSuggestion,
  MAX_CATALOG_PHOTO_BYTES,
  MAX_CATALOG_PHOTOS,
  appendCatalogPhotos,
  type CatalogPhotoSuggestion,
} from "@/lib/smartscan/catalog-photo";
import { validateSmartScanImage } from "@/lib/smartscan/schema";
import { createSmartScanThumbnail } from "@/lib/smartscan/image-processing";
function dataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === "string" ? resolve(reader.result) : reject(Error("Foto inválida"));
    reader.onerror = () => reject(Error("Não foi possível ler a foto"));
    reader.readAsDataURL(file);
  });
}
export function CatalogPhotoAssistant({
  onApply,
}: {
  onApply: (value: CatalogPhotoSuggestion) => void;
}) {
  const [images, setImages] = useState<File[]>([]),
    [suggestion, setSuggestion] = useState<CatalogPhotoSuggestion | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const previews = useMemo(() => images.map((image) => URL.createObjectURL(image)), [images]);
  useEffect(
    () => () => {
      previews.forEach((url) => URL.revokeObjectURL(url));
    },
    [previews],
  );
  async function select(files: FileList | null) {
    if (!files?.length) return;
    setError("");
    setSuggestion(null);
    setBusy(true);
    try {
      if (images.length + files.length > MAX_CATALOG_PHOTOS)
        throw Error("Use até quatro fotos do mesmo produto.");
      const selected: File[] = [];
      for (const file of Array.from(files)) {
        const problem = validateSmartScanImage(file);
        if (problem) throw Error(problem);
        let resized = await createSmartScanThumbnail(file, 1600);
        if (resized && resized.size > 600000) resized = await createSmartScanThumbnail(file, 1200);
        if (!resized || resized.size > MAX_CATALOG_PHOTO_BYTES)
          throw Error("Foto muito grande. Envie uma imagem menor.");
        selected.push(resized);
      }
      setImages(appendCatalogPhotos(images, selected));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Foto inválida.");
    } finally {
      setBusy(false);
    }
  }
  async function analyze() {
    setBusy(true);
    setError("");
    setSuggestion(null);
    try {
      setSuggestion(
        catalogPhotoSuggestion.parse(
          await suggestCatalogPhoto({ data: { images: await Promise.all(images.map(dataUrl)) } }),
        ),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Análise indisponível.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="space-y-3 rounded-xl bg-secondary p-4"
      aria-label="SmartScan somente catálogo"
    >
      <h3 className="font-semibold">SmartScan · Cadastrar por foto</h3>
      <p className="text-sm font-medium">
        A captura serve apenas para identificar o produto e nunca vira foto oficial.
      </p>
      <p className="text-sm text-muted-foreground">
        Fotografe o produto ou a etiqueta. A IA sugere; você revisa. Nada é publicado e nenhum
        estoque é lançado nesta análise. Ao analisar, você envia até quatro fotos à OpenAI.
      </p>
      <p className="text-sm font-medium">
        Fotos em sequência: frente → verso → código de barras → lote/validade (opcional). Uma foto
        já permite começar.
      </p>
      <p className="text-xs text-muted-foreground">
        {images.length}/4 fotos · cada nova foto é adicionada às anteriores.
      </p>
      <label className="relative inline-flex min-h-12 cursor-pointer items-center justify-center overflow-hidden rounded-xl bg-primary px-5 py-3 font-semibold text-primary-foreground focus-within:ring-2 focus-within:ring-primary focus-within:ring-offset-2">
        Tirar foto
        <input
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          aria-label="Tirar foto"
          type="file"
          accept="image/*"
          capture="environment"
          disabled={busy || images.length >= MAX_CATALOG_PHOTOS}
          onChange={(event) => {
            void select(event.target.files);
            event.target.value = "";
          }}
        />
      </label>
      <p className="text-xs text-muted-foreground">
        Se o aplicativo bloquear a câmera, abra esta página no Chrome ou use a galeria abaixo.
      </p>
      <label className="relative flex min-h-12 cursor-pointer items-center justify-center overflow-hidden rounded-xl border border-border-subtle bg-surface-elevated px-5 py-3 font-semibold focus-within:ring-2 focus-within:ring-primary">
        Escolher da galeria
        <input
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          aria-label="Fotos do produto"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          disabled={busy || images.length >= MAX_CATALOG_PHOTOS}
          onChange={(e) => {
            void select(e.target.files);
            e.target.value = "";
          }}
        />
      </label>
      {previews.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {previews.map((url, index) => (
            <div key={url} className="space-y-1 text-center text-xs">
              <img
                key={url}
                src={url}
                alt={"Foto " + (index + 1)}
                className="h-24 w-24 rounded-lg object-contain"
              />
              <p>Foto {index + 1}</p>
              <button
                type="button"
                disabled={busy}
                className="min-h-11 underline"
                aria-label={"Remover foto " + (index + 1)}
                onClick={() => {
                  setImages((current) => current.filter((_, i) => i !== index));
                  setSuggestion(null);
                }}
              >
                Remover
              </button>
            </div>
          ))}
        </div>
      )}
      <Btn type="button" disabled={busy || !images.length} onClick={() => void analyze()}>
        {busy ? "Processando…" : "Analisar fotos com IA"}
      </Btn>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {suggestion && (
        <div className="space-y-2 text-sm">
          <h4 className="font-semibold">Sugestões para sua revisão</h4>
          <p>{suggestion.name || "Nome não identificado"}</p>
          <p className="whitespace-pre-line leading-relaxed">
            {suggestion.description || "Descrição não identificada"}
          </p>
          {suggestion.barcode && (
            <p>Código de barras lido: {suggestion.barcode} · confira na embalagem.</p>
          )}
          {suggestion.lotCode && <p>Lote lido: {suggestion.lotCode}</p>}
          {suggestion.expiresAt && (
            <p>Validade lida: {suggestion.expiresAt.split("-").reverse().join("/")}</p>
          )}
          <p className="text-xs text-muted-foreground">
            O SKU interno é gerado automaticamente ao salvar.
          </p>
          <p>
            {[suggestion.brand, suggestion.reference, suggestion.category]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <ul>
            {suggestion.attributes.map((item) => (
              <li key={item.code}>
                {item.code}: {item.value}
              </li>
            ))}
          </ul>
          <ul>
            {suggestion.notes.map((note, index) => (
              <li key={index}>{note}</li>
            ))}
          </ul>
          <Btn type="button" onClick={() => onApply(suggestion)}>
            Usar sugestões no formulário
          </Btn>
          <p>
            Confira os campos abaixo antes de criar. Marca e categoria precisam existir no catálogo
            ou ser cadastradas por você.
          </p>
        </div>
      )}
    </section>
  );
}
