/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-nocheck -- SmartScan tables are introduced by the pending incremental migration.
import { createFileRoute, redirect } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Camera,
  Check,
  ImagePlus,
  Loader2,
  PackagePlus,
  ScanBarcode,
  Sparkles,
  X,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Btn, PageHeader, Panel, SelectInput, TextInput } from "@/components/admin/ui";
import { analyzeSmartScan, commitSmartScan } from "@/lib/smartscan/smartscan.functions";
import { createSmartScanThumbnail } from "@/lib/smartscan/image-processing";
import {
  normalizeGtin,
  smartScanStoragePath,
  validateSmartScanImage,
  type SmartScanAnalysis,
} from "@/lib/smartscan/schema";

export const Route = createFileRoute("/_authenticated/smartscan")({
  beforeLoad: async ({ context }) => {
    const result = await supabase.rpc("is_catalog_editor", { _uid: context.user.id });
    if (!result.error && result.data === true)
      throw redirect({ to: "/admin/produtos", search: { capturar: true } });
  },
  component: SmartScan,
});

type UploadedImage = {
  id: string;
  path: string;
  preview: string;
  filename: string;
  type: string;
  size: number;
  source: "camera" | "gallery";
};

function SmartScan() {
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const [organizationId, setOrganizationId] = useState("");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [images, setImages] = useState<UploadedImage[]>([]);
  const [analysis, setAnalysis] = useState<SmartScanAnalysis | null>(null);
  const [message, setMessage] = useState("");
  const [form, setForm] = useState({
    name: "",
    description: "",
    gtin: "",
    quantity: "",
    lotCode: "",
    expiresAt: "",
    locationCode: "",
    unitCost: "",
    price: "",
    packageUnit: "unit",
    unitsPerPackage: "1",
  });

  const organizations = useQuery({
    queryKey: ["smartscan-organizations"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("organizations")
        .select("id,name,is_platform")
        .order("name");
      if (error) throw error;
      return data.filter((item) => !item.is_platform);
    },
  });

  const createSession = useMutation({
    mutationFn: async () => {
      if (!organizationId) throw new Error("Selecione a empresa responsável pelo estoque.");
      const { data, error } = await supabase.rpc("smartscan_create_session", {
        _organization_id: organizationId,
        _idempotency_key: crypto.randomUUID(),
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (row) => setSessionId(row.id),
  });

  const upload = async (files: FileList | null, source: "camera" | "gallery") => {
    if (!files?.length) return;
    setMessage("");
    let activeSession = sessionId;
    if (!activeSession) activeSession = (await createSession.mutateAsync()).id;
    const accepted = Array.from(files).slice(0, Math.max(0, 8 - images.length));
    for (const file of accepted) {
      const problem = validateSmartScanImage(file);
      if (problem) {
        setMessage(problem);
        continue;
      }
      const path = smartScanStoragePath(organizationId, activeSession, file.name);
      const { error } = await supabase.storage
        .from("smartscan-media")
        .upload(path, file, { contentType: file.type, upsert: false });
      if (error) {
        setMessage(error.message);
        continue;
      }
      const thumbnail = await createSmartScanThumbnail(file);
      let thumbnailPath: string | null = null;
      if (thumbnail) {
        thumbnailPath = smartScanStoragePath(organizationId, activeSession, thumbnail.name);
        const thumbResult = await supabase.storage
          .from("smartscan-media")
          .upload(thumbnailPath, thumbnail, { contentType: thumbnail.type, upsert: false });
        if (thumbResult.error) thumbnailPath = null;
      }
      const { data: saved, error: imageError } = await supabase
        .from("catalog_scan_images")
        .insert({
          session_id: activeSession,
          organization_id: organizationId,
          storage_path: path,
          thumbnail_path: thumbnailPath,
          original_filename: file.name,
          mime_type: file.type,
          byte_size: file.size,
          source,
          position: images.length,
        })
        .select("id")
        .single();
      if (imageError) {
        setMessage(imageError.message);
        continue;
      }
      setImages((current) => [
        ...current,
        {
          id: saved.id,
          path,
          preview: URL.createObjectURL(file),
          filename: file.name,
          type: file.type,
          size: file.size,
          source,
        },
      ]);
    }
  };

  const analyze = useMutation({
    mutationFn: async () => {
      if (!sessionId || !images.length)
        throw new Error("Envie ao menos uma foto antes de analisar.");
      return analyzeSmartScan({ data: { sessionId } });
    },
    onSuccess: (result) => {
      setAnalysis(result.analysis);
      setForm((current) => ({
        ...current,
        name: result.analysis.commercial_name.value ?? current.name,
        description: result.analysis.full_description.value ?? current.description,
        gtin: result.analysis.gtin.value ?? current.gtin,
      }));
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "A análise falhou."),
  });

  const save = useMutation({
    mutationFn: async () => {
      if (!sessionId) throw new Error("Inicie uma sessão de catalogação.");
      return commitSmartScan({
        data: {
          sessionId,
          name: form.name,
          description: form.description || null,
          shortDescription: null,
          gtin: normalizeGtin(form.gtin),
          categoryId: null,
          brandId: null,
          attributes: analysis?.variant.value ? { Variante: analysis.variant.value } : {},
          quantity: form.quantity ? Number(form.quantity) : null,
          packageUnit: form.packageUnit,
          unitsPerPackage: Number(form.unitsPerPackage || 1),
          lotCode: form.lotCode || null,
          expiresAt: form.expiresAt || null,
          manufacturedAt: null,
          locationCode: form.locationCode || null,
          unitCost: form.unitCost ? Number(form.unitCost) : null,
          suggestedRetailPrice: form.price ? Number(form.price) : null,
        },
      });
    },
    onSuccess: () => {
      setMessage(
        "Produto salvo como rascunho no Catálogo Mestre. O estoque inicial foi registrado no ledger.",
      );
      setSessionId(null);
      setImages([]);
      setAnalysis(null);
      setForm({
        name: "",
        description: "",
        gtin: "",
        quantity: "",
        lotCode: "",
        expiresAt: "",
        locationCode: "",
        unitCost: "",
        price: "",
        packageUnit: "unit",
        unitsPerPackage: "1",
      });
    },
    onError: (error) =>
      setMessage(error instanceof Error ? error.message : "Não foi possível salvar o produto."),
  });

  const barcodeHint = useMemo(
    () =>
      analysis?.gtin.value
        ? `GTIN identificado: ${analysis.gtin.value}`
        : "Use a câmera ou informe o GTIN/EAN somente se ele estiver legível.",
    [analysis],
  );
  const busy = createSession.isPending || analyze.isPending || save.isPending;

  return (
    <main className="mx-auto min-h-screen max-w-3xl bg-canvas px-4 py-6 sm:px-6">
      <PageHeader
        eyebrow="Operação móvel"
        title="Cadastro por foto"
        description="Fotografe, revise e cadastre. A IA sugere dados; a confirmação é sempre humana."
      />
      <Panel className="space-y-5 p-4 sm:p-6">
        <label className="block text-sm font-medium">
          Empresa responsável pelo estoque
          <SelectInput
            className="mt-1 w-full"
            value={organizationId}
            onChange={(event) => setOrganizationId(event.target.value)}
            disabled={Boolean(sessionId)}
          >
            <option value="">Selecione a empresa</option>
            {organizations.data?.map((organization) => (
              <option key={organization.id} value={organization.id}>
                {organization.name}
              </option>
            ))}
          </SelectInput>
        </label>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Btn onClick={() => cameraInput.current?.click()} disabled={!organizationId || busy}>
            <Camera className="h-4 w-4" /> Câmera
          </Btn>
          <Btn
            variant="outline"
            onClick={() => fileInput.current?.click()}
            disabled={!organizationId || busy}
          >
            <ImagePlus className="h-4 w-4" /> Galeria
          </Btn>
          <Btn
            variant="outline"
            onClick={() =>
              setMessage(
                "A leitura automática usa o código visível na foto. Se necessário, informe o GTIN abaixo.",
              )
            }
          >
            <ScanBarcode className="h-4 w-4" /> Código
          </Btn>
        </div>
        <input
          ref={cameraInput}
          className="hidden"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          capture="environment"
          multiple
          onChange={(event) => upload(event.target.files, "camera")}
        />
        <input
          ref={fileInput}
          className="hidden"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          onChange={(event) => upload(event.target.files, "gallery")}
        />
        {images.length > 0 && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {images.map((image) => (
              <figure
                key={image.id}
                className="relative overflow-hidden rounded-xl border border-border-subtle"
              >
                <img
                  src={image.preview}
                  alt={image.filename}
                  className="aspect-square w-full object-cover"
                />
                <button
                  className="absolute right-1 top-1 rounded-full bg-black/70 p-1 text-white"
                  onClick={() =>
                    setImages((current) => current.filter((item) => item.id !== image.id))
                  }
                  aria-label="Remover imagem"
                >
                  <X className="h-4 w-4" />
                </button>
              </figure>
            ))}
          </div>
        )}
        <Btn
          className="w-full"
          onClick={() => analyze.mutate()}
          disabled={!sessionId || !images.length || busy}
        >
          {analyze.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Sparkles className="h-4 w-4" />
          )}{" "}
          Analisar fotos com OpenAI
        </Btn>
        <p className="text-xs text-muted-foreground">{barcodeHint}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm font-medium sm:col-span-2">
            Nome comercial{" "}
            <TextInput
              className="mt-1 w-full"
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
            />
          </label>
          <label className="text-sm font-medium">
            GTIN/EAN{" "}
            <TextInput
              className="mt-1 w-full"
              inputMode="numeric"
              value={form.gtin}
              onChange={(event) =>
                setForm({ ...form, gtin: event.target.value.replace(/\D/g, "") })
              }
            />
          </label>
          <label className="text-sm font-medium">
            Quantidade recebida{" "}
            <TextInput
              className="mt-1 w-full"
              inputMode="numeric"
              value={form.quantity}
              onChange={(event) => setForm({ ...form, quantity: event.target.value })}
            />
          </label>
          <label className="text-sm font-medium">
            Unidade{" "}
            <SelectInput
              className="mt-1 w-full"
              value={form.packageUnit}
              onChange={(event) => setForm({ ...form, packageUnit: event.target.value })}
            >
              <option value="unit">Unidade</option>
              <option value="box">Caixa</option>
              <option value="package">Pacote</option>
              <option value="bundle">Fardo</option>
            </SelectInput>
          </label>
          <label className="text-sm font-medium">
            Unidades por embalagem{" "}
            <TextInput
              className="mt-1 w-full"
              inputMode="numeric"
              value={form.unitsPerPackage}
              onChange={(event) => setForm({ ...form, unitsPerPackage: event.target.value })}
            />
          </label>
          <label className="text-sm font-medium">
            Lote{" "}
            <TextInput
              className="mt-1 w-full"
              value={form.lotCode}
              onChange={(event) => setForm({ ...form, lotCode: event.target.value })}
            />
          </label>
          <label className="text-sm font-medium">
            Validade{" "}
            <TextInput
              className="mt-1 w-full"
              type="date"
              value={form.expiresAt}
              onChange={(event) => setForm({ ...form, expiresAt: event.target.value })}
            />
          </label>
          <label className="text-sm font-medium">
            Localização física{" "}
            <TextInput
              className="mt-1 w-full"
              value={form.locationCode}
              onChange={(event) => setForm({ ...form, locationCode: event.target.value })}
            />
          </label>
          <label className="text-sm font-medium">
            Custo unitário{" "}
            <TextInput
              className="mt-1 w-full"
              inputMode="decimal"
              value={form.unitCost}
              onChange={(event) => setForm({ ...form, unitCost: event.target.value })}
            />
          </label>
          <label className="text-sm font-medium">
            Preço sugerido{" "}
            <TextInput
              className="mt-1 w-full"
              inputMode="decimal"
              value={form.price}
              onChange={(event) => setForm({ ...form, price: event.target.value })}
            />
          </label>
          <label className="text-sm font-medium sm:col-span-2">
            Descrição{" "}
            <textarea
              className="mt-1 min-h-24 w-full rounded-lg border border-input bg-background p-3 text-sm"
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
            />
          </label>
        </div>
        {analysis && (
          <details className="rounded-xl bg-secondary p-4 text-sm">
            <summary className="cursor-pointer font-semibold">
              Ver dados identificados e proveniência
            </summary>
            <pre className="mt-3 overflow-x-auto text-xs">{JSON.stringify(analysis, null, 2)}</pre>
          </details>
        )}
        {message && (
          <p role="status" className="rounded-lg bg-secondary p-3 text-sm">
            {message}
          </p>
        )}
        <Btn
          className="w-full"
          onClick={() => save.mutate()}
          disabled={busy || !sessionId || !form.name.trim()}
        >
          {save.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Check className="h-4 w-4" />
          )}{" "}
          Confirmar produto e estoque
        </Btn>
        <p className="text-xs text-muted-foreground">
          O produto entra como rascunho: preço e publicação comercial permanecem sob revisão. Depois
          de confirmar, a tela fica pronta para o próximo item.
        </p>
      </Panel>
    </main>
  );
}
