import { useEffect, useState } from "react";
import { Download, Camera } from "lucide-react";
import { Btn } from "@/components/admin/ui";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { installHelp } from "@/lib/catalog/install";

interface InstallPrompt extends Event {
  prompt(): Promise<unknown>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export function CatalogInstall() {
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [installed, setInstalled] = useState(false);
  const [help, setHelp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [instructions, setInstructions] = useState("");

  useEffect(() => {
    const mode = window.matchMedia("(display-mode: standalone)");
    const sync = () =>
      setInstalled(mode.matches || ("standalone" in navigator && navigator.standalone === true));
    sync();
    setInstructions(installHelp(navigator.userAgent));
    const available = (event: Event) => {
      if (!("prompt" in event) || !("userChoice" in event)) return;
      event.preventDefault();
      setPrompt(event as InstallPrompt);
    };
    const done = () => {
      setInstalled(true);
      setPrompt(null);
      setHelp(false);
    };
    window.addEventListener("beforeinstallprompt", available);
    window.addEventListener("appinstalled", done);
    mode.addEventListener("change", sync);
    // No offline cache: private catalog data and authenticated responses stay on the server.
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker
        .register("/catalog-sw.js", { scope: "/admin/" })
        .catch(() => undefined);
    }
    return () => {
      window.removeEventListener("beforeinstallprompt", available);
      window.removeEventListener("appinstalled", done);
      mode.removeEventListener("change", sync);
    };
  }, []);

  async function install() {
    if (!prompt) {
      setHelp(true);
      return;
    }
    setBusy(true);
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      if (choice.outcome !== "accepted") setHelp(true);
    } catch {
      setHelp(true);
    } finally {
      setPrompt(null);
      setBusy(false);
    }
  }

  if (installed) return null;
  return (
    <>
      <div className="admin-card mb-5 flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="min-w-0">
          <p className="font-semibold">Cadastro mais rápido no celular</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Coloque a BemMais na tela inicial e abra direto na foto.
          </p>
        </div>
        <Btn onClick={() => void install()} disabled={busy}>
          <Download className="h-4 w-4" aria-hidden /> {busy ? "Abrindo…" : "Adicionar ao celular"}
        </Btn>
      </div>
      {help && (
        <Dialog open={help} onOpenChange={setHelp}>
          <DialogContent>
            <DialogTitle>BemMais na tela inicial</DialogTitle>
            <DialogDescription>Um atalho para agilizar o cadastro no celular.</DialogDescription>
            <div className="space-y-4">
              <p className="leading-relaxed">{instructions}</p>
              <p className="text-sm text-muted-foreground">
                Depois, toque no ícone BemMais Catálogo para cadastrar. É necessário ter internet;
                seu acesso continua protegido pelo login.
              </p>
              <a
                href="/admin/produtos?capturar=true"
                className="inline-flex min-h-12 items-center gap-2 font-semibold text-primary"
              >
                <Camera className="h-4 w-4" aria-hidden /> Cadastrar por foto agora
              </a>
              <Btn onClick={() => setHelp(false)}>Entendi</Btn>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
