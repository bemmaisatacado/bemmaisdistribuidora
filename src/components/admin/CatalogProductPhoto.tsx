import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Panel, Btn } from "./ui";
import { capturePayload } from "@/lib/smartscan/catalog-capture";
import {
  searchCaptureImages,
  previewCaptureImage,
  attachCatalogCaptureImage,
} from "@/lib/smartscan/catalog-capture.functions";

export function CatalogProductPhoto({
  product,
  onSaved,
}: {
  product: { id: string; name: string; reference?: string | null; brand_id?: string | null };
  onSaved: () => unknown;
}) {
  const cache = useQueryClient();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [success, setSuccess] = useState(false);
  const [candidates, setCandidates] = useState<Awaited<
    ReturnType<typeof searchCaptureImages>
  > | null>(null);
  const [selected, setSelected] = useState<Awaited<ReturnType<typeof previewCaptureImage>> | null>(
    null,
  );
  const intent = () =>
    capturePayload.parse({
      name: product.name,
      reference: product.reference ?? "",
      brandId: product.brand_id ?? null,
      categoryId: null,
      description: "",
      shortDescription: "",
      variants: [
        {
          attributes: {},
          quantity: null,
          unitCode: null,
          unitsPerPackage: null,
          barcode: null,
          lotCode: null,
          expiresAt: null,
        },
      ],
    });
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setSuccess(false);
    try {
      await action();
    } catch (e) {
      setError(
        e instanceof Error && /[áéíóúãõç]|produto|foto|catálogo/i.test(e.message)
          ? e.message
          : "Não foi possível salvar a foto. Tente novamente.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel
      title="Buscar foto do produto"
      description="Escolha uma foto correspondente ao produto. Ao confirmar, ela entra na mídia; a captura de identificação não é utilizada."
    >
      <div className="space-y-4 p-5">
        <Btn
          disabled={busy}
          onClick={() =>
            void run(async () => {
              setSelected(null);
              setCandidates(await searchCaptureImages({ data: intent() }));
            })
          }
        >
          {busy ? "Aguarde…" : "Buscar fotos do produto"}
        </Btn>
        {candidates?.length === 0 && (
          <p>Nenhuma foto disponível. Tente novamente com o nome e a marca completos.</p>
        )}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {candidates?.map((candidate) => (
            <button
              type="button"
              key={candidate.token}
              disabled={busy}
              className="rounded-xl border border-border-subtle p-2 text-left text-sm focus-visible:ring-2 focus-visible:ring-primary"
              onClick={() =>
                void run(async () =>
                  setSelected(
                    await previewCaptureImage({
                      data: { product: intent(), token: candidate.token },
                    }),
                  ),
                )
              }
            >
              <img
                src={candidate.imageUrl}
                alt={candidate.caption}
                referrerPolicy="no-referrer"
                className="h-28 w-full object-contain"
                loading="lazy"
              />
              <span className="mt-2 block">Conferir esta foto</span>
            </button>
          ))}
        </div>
        {selected && (
          <div className="space-y-3">
            <img
              src={selected.dataUrl}
              alt="Foto escolhida para o produto"
              className="mx-auto max-h-56 max-w-full object-contain"
            />
            <a
              href={selected.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm underline"
            >
              Ver página de origem
            </a>
            <p className="text-sm">
              Ao confirmar, você declara que a foto corresponde ao produto e que tem autorização
              para usá-la. A primeira foto será a principal; fotos existentes serão preservadas.
            </p>
            <Btn
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await attachCatalogCaptureImage({
                    data: {
                      productId: product.id,
                      product: intent(),
                      token: selected.token,
                      approved: true,
                    },
                  });
                  await Promise.resolve(onSaved());
                  await cache.invalidateQueries({ queryKey: ["catalog-central"] });
                  await cache.invalidateQueries({ queryKey: ["catalog-metrics"] });
                  setSelected(null);
                  setCandidates(null);
                  setSuccess(true);
                })
              }
            >
              {busy ? "Salvando foto…" : "Usar esta foto na mídia"}
            </Btn>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        {success && (
          <p role="status" className="text-sm text-success">
            Foto salva na mídia do produto.
          </p>
        )}
      </div>
    </Panel>
  );
}
