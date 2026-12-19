import { Coffee, Milk, SprayCan, Droplets, Baby, CookingPot } from "lucide-react";
import { Container, Reveal, Section, SectionHeader } from "./primitives";
const CATS = [
  {
    title: "Mercearia",
    text: "Alimentos e itens para a despensa.",
    icon: Coffee,
    color: "bg-amber-50 text-amber-900",
  },
  {
    title: "Bebidas",
    text: "Opções para acompanhar a rotina.",
    icon: Milk,
    color: "bg-orange-50 text-orange-900",
  },
  {
    title: "Higiene e beleza",
    text: "Cuidado pessoal no dia a dia.",
    icon: Droplets,
    color: "bg-rose-50 text-rose-900",
  },
  {
    title: "Limpeza",
    text: "Produtos para os cuidados com a casa.",
    icon: SprayCan,
    color: "bg-teal-50 text-teal-900",
  },
  {
    title: "Cuidados infantis",
    text: "Itens de cuidado para a família.",
    icon: Baby,
    color: "bg-sky-50 text-sky-900",
  },
  {
    title: "Utilidades domésticas",
    text: "Praticidade para dentro de casa.",
    icon: CookingPot,
    color: "bg-stone-100 text-stone-900",
  },
];
export function CatalogCategories() {
  return (
    <Section id="produtos">
      <Container>
        <SectionHeader
          eyebrow="Linhas de produtos"
          title={
            <>
              O dia a dia do seu cliente.
              <br />
              <span className="text-primary">As possibilidades do seu negócio.</span>
            </>
          }
          subtitle="Um mix de produtos de consumo para quem quer abastecer seu ponto de venda ou começar a revender."
        />
        <div className="mt-10 grid grid-cols-2 gap-3 lg:grid-cols-3 lg:gap-5">
          {CATS.map(({ title, text, icon: Icon, color }, i) => (
            <Reveal
              key={title}
              delay={i * 60}
              className={
                "relative flex min-h-52 flex-col justify-between overflow-hidden rounded-3xl p-5 sm:min-h-60 sm:p-7 " +
                color
              }
            >
              <Icon className="mb-8 h-12 w-12 shrink-0 opacity-80" strokeWidth={1.3} aria-hidden />
              <div>
                <h3 className="text-base font-bold leading-snug sm:text-xl">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed opacity-70">{text}</p>
              </div>
            </Reveal>
          ))}
        </div>
        <p className="mt-6 text-sm leading-relaxed text-muted-foreground">
          Consulte os produtos disponíveis, as quantidades e as condições de cada fornecedor com a
          equipe BemMais.
        </p>
      </Container>
    </Section>
  );
}
