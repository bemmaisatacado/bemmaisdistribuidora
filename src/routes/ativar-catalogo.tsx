import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/integrations/supabase/client";
import { catalogPasswordValid, readCatalogToken } from "@/lib/admin/catalog-access";

export const Route = createFileRoute("/ativar-catalogo")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Ativar acesso ao catálogo — BemMais" },
      { name: "robots", content: "noindex,nofollow" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: ActivateCatalog,
});
type ActivationRpc = { rpc(name: "accept_catalog_invitation"): PromiseLike<{ error: unknown }> };
function ActivateCatalog() {
  const [token] = useState(() => readCatalogToken(window.location.hash));
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [verified, setVerified] = useState(false);
  const [done, setDone] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    window.history.replaceState(null, "", window.location.pathname);
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!token || !catalogPasswordValid(password, confirmation)) {
      setMessage("Use pelo menos 6 caracteres e confirme a mesma senha.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      if (!verified) {
        // Explicit user action, not an automatic link preview or scanner.
        await supabase.auth.signOut({ scope: "local" });
        const result = await supabase.auth.verifyOtp({ token_hash: token, type: "invite" });
        if (result.error || !result.data.session)
          throw new Error(
            "Link inválido, expirado ou já utilizado. Peça um novo acesso à BemMais.",
          );
        setVerified(true);
      }
      const updated = await supabase.auth.updateUser({ password });
      if (updated.error)
        throw new Error(
          "Senha não aceita pelo serviço de autenticação. Use uma senha mais forte e tente novamente.",
        );
      const accepted = await (supabase as unknown as ActivationRpc).rpc(
        "accept_catalog_invitation",
      );
      if (accepted.error)
        throw new Error(
          "Senha definida, mas o acesso não foi liberado. Contate a BemMais; não crie outra conta.",
        );
      setPassword("");
      setConfirmation("");
      setDone(true);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Ativação indisponível.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="mx-auto max-w-md space-y-4 px-6 py-16">
      <h1 className="text-2xl font-bold">Ative seu acesso ao catálogo</h1>
      {done ? (
        <>
          <p>Acesso somente ao catálogo ativado.</p>
          <Link to="/admin/produtos">Abrir produtos</Link>
        </>
      ) : (
        <>
          <p>
            Defina sua senha pessoal, com no mínimo 6 caracteres. Não compartilhe sua senha ou este
            link.
          </p>
          {!token && (
            <p role="alert">Link ausente ou inválido. Solicite o link individual à BemMais.</p>
          )}
          <form onSubmit={submit} className="space-y-4">
            <label className="block">
              Nova senha
              <input
                className="mt-2 w-full rounded border p-3"
                type="password"
                minLength={6}
                required
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
            <label className="block">
              Confirme a senha
              <input
                className="mt-2 w-full rounded border p-3"
                type="password"
                minLength={6}
                required
                autoComplete="new-password"
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
              />
            </label>
            <button
              className="rounded bg-primary px-5 py-3 text-primary-foreground disabled:opacity-50"
              disabled={busy || !token}
            >
              {busy ? "Ativando…" : "Definir senha e ativar"}
            </button>
          </form>
        </>
      )}
      {message && <p role="alert">{message}</p>}
    </main>
  );
}
