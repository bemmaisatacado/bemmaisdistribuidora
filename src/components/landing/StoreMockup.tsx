import { Coffee, Milk, SprayCan, ShoppingBasket, Store, Droplets } from "lucide-react";
import { cn } from "@/lib/utils";

const LINES = [
  {
    icon: Coffee,
    name: "Mercearia",
    text: "Para a despensa",
    color: "bg-amber-100 text-amber-800",
  },
  { icon: Milk, name: "Bebidas", text: "Para o dia a dia", color: "bg-orange-100 text-orange-700" },
  { icon: SprayCan, name: "Limpeza", text: "Para a casa", color: "bg-teal-100 text-teal-800" },
];

/** Illustration of the new commercial positioning, never a live catalog or offer. */
export function BrowserStore({ className }: { className?: string; eager?: boolean }) {
  return (
    <figure
      aria-label="Ilustração de um minimercado com linhas de mercearia, bebidas e limpeza"
      className={cn(
        "overflow-hidden rounded-2xl border border-border bg-card text-foreground shadow-lift",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border bg-surface px-4 py-3">
        <span className="flex gap-1.5" aria-hidden>
          {[0, 1, 2].map((n) => (
            <span key={n} className="h-2 w-2 rounded-full bg-foreground/15" />
          ))}
        </span>
        <span className="text-[9px] font-semibold uppercase tracking-widest text-muted-foreground">
          Exemplo visual · produtos de consumo
        </span>
      </div>
      <div className="grid h-8 grid-cols-8 overflow-hidden" aria-hidden>
        {Array.from({ length: 8 }, (_, i) => (
          <span key={i} className={cn("rounded-b-xl", i % 2 ? "bg-orange-50" : "bg-primary")} />
        ))}
      </div>
      <div className="p-5 sm:p-7">
        <div className="flex items-center gap-3">
          <Store className="h-8 w-8 shrink-0 text-primary" aria-hidden />
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
              Comércio de bairro
            </p>
            <p className="font-display text-xl font-bold sm:text-2xl">
              Seu mercado. <span className="text-primary">Bem mais.</span>
            </p>
          </div>
        </div>
        <p className="mt-4 max-w-sm text-sm leading-relaxed text-muted-foreground">
          O cuidado com o seu negócio começa pelos produtos que fazem parte da rotina do cliente.
        </p>
        <div className="mt-6 grid grid-cols-3 gap-2 sm:gap-3">
          {LINES.map(({ icon: Icon, name, text, color }) => (
            <div key={name} className="min-w-0">
              <div className={cn("grid aspect-[3/4] place-items-center rounded-t-2xl", color)}>
                <Icon className="h-12 w-12 sm:h-16 sm:w-16" strokeWidth={1.3} aria-hidden />
              </div>
              <div className="h-2 rounded-b bg-stone-200" aria-hidden />
              <p className="mt-3 text-xs font-bold sm:text-sm">{name}</p>
              <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground sm:text-xs">
                {text}
              </p>
            </div>
          ))}
        </div>
        <div className="mt-6 flex items-center gap-2 border-t border-border pt-4 text-xs font-semibold text-muted-foreground">
          <ShoppingBasket className="h-4 w-4 shrink-0 text-primary" aria-hidden /> Conheça as linhas
          e consulte as condições com a BemMais.
        </div>
      </div>
    </figure>
  );
}

export function PhoneStore({ className }: { className?: string }) {
  return (
    <div
      aria-label="Ilustração do catálogo no celular"
      className={cn(
        "w-28 rounded-[1.75rem] border-[6px] border-ink bg-card p-3 text-foreground shadow-lift sm:w-40",
        className,
      )}
    >
      <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-foreground/10" aria-hidden />
      <p className="text-[10px] font-extrabold">
        BEM<span className="text-primary">MAIS</span>
      </p>
      <div className="my-3 grid aspect-square place-items-center rounded-xl bg-orange-50">
        <ShoppingBasket className="h-12 w-12 text-primary" strokeWidth={1.4} aria-hidden />
      </div>
      <p className="text-xs font-bold leading-snug">Seu negócio mais perto do cliente.</p>
      <div className="mt-3 flex items-center gap-2 text-[9px] text-muted-foreground">
        <Droplets className="h-3 w-3 text-primary" aria-hidden /> Higiene e beleza
      </div>
      <p className="mt-3 border-t border-border pt-2 text-[8px] text-muted-foreground">
        Composição ilustrativa
      </p>
    </div>
  );
}
