import { ArrowRight, Boxes, PackageOpen, Rocket, ShoppingBasket } from "lucide-react";
import { Button, Container, Eyebrow, Reveal, Section } from "./primitives";

const PATHS = [
  {
    icon: Rocket,
    kicker: "Começar a revender",
    tag: "Seu primeiro passo",
    text: "Conheça os produtos e consulte as formas de compra disponíveis para o seu momento.",
  },
  {
    icon: PackageOpen,
    kicker: "Montar meu mix",
    tag: "Variedade com propósito",
    text: "Escolha linhas de consumo que façam sentido para os clientes do seu bairro.",
  },
  {
    icon: Boxes,
    kicker: "Abastecer meu mercado",
    tag: "Compra por volume",
    text: "Consulte apresentações em unidade, pacote, caixa ou fardo e os mínimos de cada produto.",
  },
];

export function SellingModes() {
  return (
    <Section id="formas-de-vender" className="bg-background">
      <Container>
        <div className="grid items-center gap-10 lg:grid-cols-[1fr_1fr] lg:gap-16">
          <Reveal>
            <Eyebrow>Por onde começar</Eyebrow>
            <h2 className="mt-5 text-[clamp(2rem,4.6vw,3.5rem)] font-bold uppercase leading-[1.02]">
              E se a sua próxima venda <span className="text-primary">começasse hoje?</span>
            </h2>
            <p className="mt-5 max-w-lg text-base leading-relaxed text-muted-foreground sm:text-lg">
              Você não precisa começar com uma grande estrutura. Na BemMais, você encontra
              diferentes caminhos para entrar no mercado, testar produtos e desenvolver sua
              operação.
            </p>
            <Button href="/oportunidade" size="lg" className="mt-8">
              Escolher como começar <ArrowRight className="h-4 w-4" />
            </Button>
          </Reveal>
          <Reveal delay={100} className="relative">
            <div className="flex aspect-[4/3] flex-col justify-between rounded-3xl bg-orange-50 p-7 text-stone-900 shadow-lift sm:p-10">
              <ShoppingBasket className="h-16 w-16 text-primary" strokeWidth={1.3} aria-hidden />
              <p className="max-w-sm font-display text-3xl font-bold leading-tight sm:text-4xl">
                O essencial para o seu cliente voltar.
              </p>
              <p className="max-w-xs text-sm leading-relaxed text-stone-600">
                Um bom mix começa entendendo o seu bairro. A BemMais quer fazer parte dessa
                construção.
              </p>
            </div>
            <div className="absolute -bottom-5 left-5 flex items-center gap-3 rounded-2xl bg-ink px-4 py-3 text-ink-foreground shadow-lift">
              <span className="h-2 w-2 animate-pulse rounded-full bg-primary" />
              <span className="text-xs font-bold uppercase tracking-wider">
                Sua loja, seu ritmo
              </span>
            </div>
          </Reveal>
        </div>

        <div className="mt-16 grid gap-4 md:grid-cols-3">
          {PATHS.map((p, i) => (
            <Reveal
              key={p.tag}
              delay={i * 90}
              className="group relative overflow-hidden rounded-3xl border border-border bg-card p-7 transition-all duration-300 hover:-translate-y-1 hover:border-primary/40 hover:shadow-lift"
            >
              <span className="absolute right-6 top-6 font-display text-5xl font-bold text-foreground/5">
                0{i + 1}
              </span>
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-ink text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                <p.icon className="h-5 w-5" />
              </span>
              <h3 className="mt-6 text-xl font-bold uppercase leading-tight">{p.kicker}</h3>
              <p className="mt-1 text-sm font-bold uppercase tracking-[0.18em] text-primary">
                {p.tag}
              </p>
              <p className="mt-4 text-sm leading-relaxed text-muted-foreground">{p.text}</p>
            </Reveal>
          ))}
        </div>
      </Container>
    </Section>
  );
}
