import { useEffect, useMemo, useRef, useState } from "react";
import { Btn } from "./ui";
import { suggestCatalogPhoto } from "@/lib/smartscan/catalog-photo.functions";
import {
  catalogPhotoSuggestion,
  MAX_CATALOG_PHOTO_BYTES,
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
  onApply: (value: CatalogPhotoSuggestion, images: File[]) => void;
}) {
  const camera = useRef<HTMLInputElement>(null);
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
    setImages([]);
    setBusy(true);
    try {
      if (files.length > 2) throw Error("Selecione até duas fotos do mesmo produto.");
      const selected: File[] = [];
      for (const file of Array.from(files)) {
        const problem = validateSmartScanImage(file);
        if (problem) throw Error(problem);
        const resized = await createSmartScanThumbnail(file, 1600);
        if (!resized || resized.size > MAX_CATALOG_PHOTO_BYTES)
          throw Error("Foto muito grande. Envie uma imagem menor.");
        selected.push(resized);
      }
      setImages(selected);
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
      <p className="text-sm text-muted-foreground">
        Envie até duas fotos nítidas do mesmo produto ou da etiqueta. A IA sugere; você revisa. Nada
        é publicado e nenhum estoque é lançado. As fotos serão enviadas à OpenAI para análise ao
        clicar em analisar.
      </p>
      <input
        ref={camera}
        className="hidden"
        aria-label="Fotografar produto"
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(event) => void select(event.target.files)}
      />
      <Btn type="button" disabled={busy} onClick={() => camera.current?.click()}>
        Tirar foto
      </Btn>
      <label className="block text-sm">
        Fotografar ou escolher imagens
        <input
          className="mt-2 block w-full text-sm"
          aria-label="Fotos do produto"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          disabled={busy}
          onChange={(e) => void select(e.target.files)}
        />
      </label>
      {previews.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {previews.map((url, index) => (
            <img
              key={url}
              src={url}
              alt={"Foto " + (index + 1)}
              className="h-24 w-24 rounded-lg object-contain"
            />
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
          <p>{suggestion.description || "Descrição não identificada"}</p>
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
          <Btn type="button" onClick={() => onApply(suggestion, images)}>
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
