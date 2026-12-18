import { useState, type FormEvent } from "react";
import { generateCatalogInvitation } from "@/lib/admin/catalog-invite.functions";
import { Btn, Panel, TextInput } from "@/components/admin/ui";

export function CatalogInvite() {
  const [email, setEmail] = useState("");
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setLink("");
    setMessage("");
    try {
      const result = await generateCatalogInvitation({ data: { email } });
      setLink(result.url);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Convite indisponível.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel>
      <h2 className="font-semibold">Convidar — somente catálogo</h2>
      <p className="mb-4 text-sm text-muted-foreground">
        Produtos em rascunho e mídia. Sem estoque, financeiro ou aprovação. Nenhum e-mail
        automático: encaminhe o link individual pelo WhatsApp. Não compartilhe com outras pessoas.
      </p>
      <form onSubmit={submit} className="flex flex-wrap gap-3">
        <TextInput
          aria-label="E-mail do catalogador"
          type="email"
          required
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
            setLink("");
          }}
        />
        <Btn disabled={busy} type="submit">
          {busy ? "Gerando…" : "Gerar link de ativação"}
        </Btn>
      </form>
      {link && (
        <div className="mt-4 space-y-2">
          <input
            className="w-full rounded border p-3"
            aria-label="Link privado de ativação"
            value={link}
            readOnly
          />
          <Btn
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(link);
                setMessage("Link copiado. Encaminhe apenas ao destinatário.");
              } catch {
                setMessage("Selecione e copie o link acima.");
              }
            }}
          >
            Copiar link
          </Btn>
          <p className="text-sm">
            Uso único e validade definida pelo Supabase Auth. O destinatário define a senha na
            ativação.
          </p>
        </div>
      )}
      {message && (
        <p role="status" className="mt-3 text-sm">
          {message}
        </p>
      )}
    </Panel>
  );
}
