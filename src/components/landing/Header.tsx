import { useEffect, useState, type MouseEvent } from "react";
import { Menu, X } from "lucide-react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Button, Container, Logo } from "./primitives";
import { cn } from "@/lib/utils";
import {
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetClose,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";

const NAV = [
  { label: "Produtos", href: "#produtos" },
  { label: "Comunidade", href: "/oportunidade" },
  { label: "Como funciona", href: "#como-funciona" },
  { label: "Sua Loja", href: "#sua-loja" },
  { label: "Recursos", href: "#recursos" },
  { label: "Academia", href: "#academy" },
];

export function Header() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  function followMenuLink(event: MouseEvent<HTMLAnchorElement>, href: string) {
    event.preventDefault();
    setOpen(false);
    if (href.startsWith("#")) {
      void navigate({ to: "/", hash: href.slice(1) });
    } else {
      window.location.assign(href);
    }
  }

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 1024px)");
    const closeOnDesktop = () => {
      if (desktop.matches) setOpen(false);
    };
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, []);

  return (
    <header
      className={cn(
        "sticky top-0 z-50 bg-background/90 backdrop-blur transition-[box-shadow,border-color] duration-300",
        scrolled ? "border-b border-border shadow-soft" : "border-b border-transparent",
      )}
    >
      <Container className="flex h-18 items-center justify-between gap-6 py-3">
        <Link to="/" aria-label="BemMais Distribuidora — início">
          <Logo className="-my-3 h-14 sm:h-16" />
        </Link>

        <nav aria-label="Principal" className="hidden lg:block">
          <ul className="flex items-center gap-8">
            {NAV.map((n) => (
              <li key={n.href}>
                <a
                  href={n.href}
                  className="text-sm font-semibold text-foreground/75 transition-colors hover:text-foreground"
                >
                  {n.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="hidden items-center gap-2 lg:flex">
          <Button variant="ghost" to="/entrar">
            Entrar
          </Button>
          <Button to="/criar-conta">Criar minha conta</Button>
        </div>

        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger asChild>
            <button
              type="button"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border lg:hidden"
              aria-label="Abrir menu"
            >
              <Menu className="h-5 w-5" aria-hidden />
            </button>
          </SheetTrigger>
          <SheetContent
            side="right"
            className="flex h-[100dvh] w-full max-w-none flex-col gap-0 border-0 bg-[#faf9f6] px-5 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] text-foreground sm:max-w-none [&>button]:hidden motion-reduce:animate-none motion-reduce:transition-none"
          >
            <SheetTitle className="sr-only">Menu principal</SheetTitle>
            <SheetDescription className="sr-only">
              Navegue pelas seções da BemMais ou acesse sua conta.
            </SheetDescription>
            <div className="flex shrink-0 items-center justify-between gap-4 border-b border-border pb-4">
              <Link
                to="/"
                onClick={() => setOpen(false)}
                aria-label="BemMais Distribuidora — início"
              >
                <Logo className="h-12 max-w-[calc(100vw-7rem)]" />
              </Link>
              <SheetClose asChild>
                <button
                  type="button"
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border"
                  aria-label="Fechar menu"
                >
                  <X className="h-5 w-5" aria-hidden />
                </button>
              </SheetClose>
            </div>
            <nav
              aria-label="Navegação do celular"
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-3"
            >
              <ul className="divide-y divide-border">
                {NAV.map((n) => (
                  <li key={n.href}>
                    <a
                      href={n.href}
                      onClick={(event) => followMenuLink(event, n.href)}
                      className="flex min-h-13 items-center py-3 font-display text-lg font-semibold leading-snug text-foreground"
                    >
                      {n.label}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
            <div className="grid shrink-0 gap-3 border-t border-border pt-4">
              <Link
                to="/criar-conta"
                onClick={(event) => followMenuLink(event, "/criar-conta")}
                className="flex min-h-12 items-center justify-center rounded-full bg-primary px-5 py-3 text-center text-sm font-bold uppercase text-primary-foreground"
              >
                Criar minha conta
              </Link>
              <Link
                to="/entrar"
                onClick={(event) => followMenuLink(event, "/entrar")}
                className="flex min-h-12 items-center justify-center rounded-full border border-border bg-white px-5 py-3 text-center text-sm font-bold uppercase text-foreground"
              >
                Entrar
              </Link>
            </div>
          </SheetContent>
        </Sheet>
      </Container>
    </header>
  );
}
