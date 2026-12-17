"use client";

import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { Tabs } from "@/components/ui/Tabs";

const tablistDe = (caixa: HTMLElement | null) => caixa?.querySelector<HTMLElement>('[role="tablist"]') ?? null;

/**
 * `Tabs` com setas ‹ › nas pontas para quando as abas não cabem na largura (ex.: uma aba por
 * loja). Cada seta rola ~70% da área visível e só fica ativa se há aba escondida daquele lado;
 * um degradê leve na borda avisa que tem mais. As setas ficam fora do tablist e fora do Tab
 * (o teclado continua com ←/→/Home/End dentro das abas). Sem overflow, as setas nem aparecem.
 * A aba ativa entra na tela ao abrir e ao trocar (o próprio `Tabs` faz o scrollIntoView).
 */
export function TabsRolaveis<T extends string>({
  rotuloAnterior = "Anteriores",
  rotuloProximo = "Próximas",
  ...props
}: ComponentProps<typeof Tabs<T>> & { rotuloAnterior?: string; rotuloProximo?: string }) {
  const caixaRef = useRef<HTMLDivElement>(null);
  const [lados, setLados] = useState({ esq: false, dir: false });

  const medir = useCallback(() => {
    const el = tablistDe(caixaRef.current);
    if (!el) return;
    const esq = el.scrollLeft > 1;
    const dir = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setLados((a) => (a.esq === esq && a.dir === dir ? a : { esq, dir }));
  }, []);

  useEffect(() => {
    const el = tablistDe(caixaRef.current);
    if (!el) return;
    medir();
    el.addEventListener("scroll", medir, { passive: true });
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", medir);
      ro.disconnect();
    };
  }, [medir]);

  // Abas mudaram (carregou a lista de lojas) ou trocou a ativa: remede depois do scrollIntoView.
  useEffect(() => {
    const id = requestAnimationFrame(medir);
    return () => cancelAnimationFrame(id);
  }, [medir, props.itens, props.ativa]);

  function rolar(sentido: -1 | 1) {
    const el = tablistDe(caixaRef.current);
    if (!el) return;
    const reduzir = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({ left: sentido * el.clientWidth * 0.7, behavior: reduzir ? "auto" : "smooth" });
  }

  const temOverflow = lados.esq || lados.dir;
  const seta = "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition-opacity duration-150 hover:bg-[var(--bg-muted)] hover:text-[var(--text-strong)] disabled:pointer-events-none disabled:opacity-25";
  const degrade = "pointer-events-none absolute inset-y-0 w-6 transition-opacity duration-150";

  return (
    <div className="flex items-center gap-1">
      {temOverflow && (
        <button type="button" tabIndex={-1} aria-label={rotuloAnterior} disabled={!lados.esq} onClick={() => rolar(-1)} className={seta}>
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      <div ref={caixaRef} className="relative min-w-0 flex-1">
        <Tabs {...props} />
        <span aria-hidden="true" className={cn(degrade, "left-0 bg-gradient-to-r from-[var(--bg-app)] to-transparent", lados.esq ? "opacity-100" : "opacity-0")} />
        <span aria-hidden="true" className={cn(degrade, "right-0 bg-gradient-to-l from-[var(--bg-app)] to-transparent", lados.dir ? "opacity-100" : "opacity-0")} />
      </div>
      {temOverflow && (
        <button type="button" tabIndex={-1} aria-label={rotuloProximo} disabled={!lados.dir} onClick={() => rolar(1)} className={seta}>
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
