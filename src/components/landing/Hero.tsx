import { ArrowRight, ShoppingBasket, Store, Package, SprayCan } from "lucide-react";
import { Button, Container } from "./primitives";
import { BrowserStore, PhoneStore } from "./StoreMockup";

function Toast({
  icon: Icon,
  title,
  sub,
  className,
  delay = 0,
}: {
  icon: typeof Store;
  title: string;
  sub: string;
  className?: string;
  delay?: number;
}) {
  return (
    <div
      className={`glass-dark float-y flex items-center gap-3 rounded-2xl px-3.5 py-2.5 text-ink-foreground shadow-lift ${className ?? ""}`}
      style={{ animationDelay: `${delay}s` }}
    >
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
        <Icon className="h-4 w-4" />
      </span>
      <div className="leading-tight">
        <p className="text-xs font-bold">{title}</p>
        <p className="text-[10px] text-ink-muted">{sub}</p>
      </div>
    </div>
  );
}

const STRIP = ["Mercearia", "Bebidas", "Higiene e beleza", "Limpeza"];

export function Hero() {
  return (
    <section className="relative overflow-hidden bg-ink pt-8 pb-12 text-ink-foreground sm:pt-12 lg:pt-16 lg:pb-20">
      <div className="bg-grid-dark absolute inset-0" aria-hidden />
      <div className="orb -right-24 top-10 h-[28rem] w-[28rem] bg-primary/30" aria-hidden />
      <div
        className="orb -left-40 bottom-0 h-80 w-80 bg-primary/15"
        style={{ animationDelay: "-8s" }}
        aria-hidden
      />

      <Container className="relative grid items-center gap-12 lg:grid-cols-[1.05fr_1fr] lg:gap-10">
        <div>
          <p className="inline-flex items-center gap-2 rounded-full border border-ink-border px-4 py-2 text-[11px] font-bold uppercase tracking-[0.2em] text-ink-muted">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" /> Para mercadinhos,
            minimercados e revendedores.
          </p>
          <h1 className="mt-5 text-[clamp(1.9rem,4.6vw,3.65rem)] font-bold uppercase leading-[1.05] tracking-tight">
            Abasteça seu negócio.
            <br />
            <span className="text-gradient">Venda bem mais.</span>
          </h1>
          <p className="mt-5 max-w-lg text-[0.95rem] leading-relaxed text-ink-muted sm:text-base">
            Produtos do dia a dia para o seu comércio de bairro. Conheça as linhas de mercearia,
            bebidas, higiene e limpeza da BemMais — para quem já tem um mercado ou quer começar a
            revender.
          </p>
          <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <Button href="/oportunidade" size="lg" className="shadow-glow">
              Conhecer a comunidade <ArrowRight className="h-4 w-4" />
            </Button>
            <Button href="#produtos" variant="light" size="lg">
              Ver linhas de produtos
            </Button>
          </div>
          <ul className="mt-7 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-ink-border pt-5 text-[10px] font-bold uppercase tracking-[0.14em] text-ink-muted sm:text-[11px]">
            {STRIP.map((s, i) => (
              <li key={s} className="flex items-center gap-3">
                {i > 0 && (
                  <span className="text-primary" aria-hidden>
                    •
                  </span>
                )}
                <span>{s}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="relative mx-auto w-full max-w-md pb-10 sm:max-w-xl lg:max-w-none lg:pr-6">
          <div className="absolute -inset-4 rounded-[2rem] bg-primary/20 blur-3xl" aria-hidden />
          <div className="tilt-3d scanline relative rounded-2xl">
            <BrowserStore eager />
          </div>
          <PhoneStore className="float-y absolute -bottom-2 -right-1 sm:-right-4" />
          <Toast
            icon={Store}
            title="Comércio de bairro"
            sub="Mercadinhos e minimercados"
            className="absolute -left-2 top-[8%] hidden sm:flex lg:-left-8"
          />
          <Toast
            icon={ShoppingBasket}
            title="Produtos de consumo"
            sub="Para a rotina do seu cliente"
            className="absolute -left-2 top-[62%] hidden sm:flex lg:-left-12"
            delay={-2}
          />
          <Toast
            icon={Package}
            title="Mercearia e bebidas"
            sub="Conheça as linhas de produtos"
            className="absolute -top-5 right-10 hidden md:flex"
            delay={-4}
          />
          <Toast
            icon={SprayCan}
            title="Higiene e limpeza"
            sub="Cuidado no dia a dia"
            className="absolute -bottom-3 left-6 hidden sm:flex"
            delay={-3}
          />
        </div>
      </Container>
    </section>
  );
}
