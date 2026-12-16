"use client";

import { useRef, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";
import { useIndicadorDeslizante } from "@/lib/hooks/useIndicadorDeslizante";

export type OpcaoFiltroRapido<T extends string> = {
  valor: T;
  label: string;
  /** Quantidade de itens nessa opção (ex.: "Novos 12"). Opcional. */
  contagem?: number;
};

/**
 * Filtro rápido em chips (escolha única), como os chips de situação do protótipo. Quebra
 * linha quando não cabe; o fundo do chip marcado desliza até o novo (180 ms). Teclado igual
 * ao segmentado: ←/→ trocam, só o marcado entra no Tab.
 *
 * Diferença para o `SegmentedToggle`: chips com borda própria e contagem, para filtros de
 * lista com várias opções; o segmentado é para 2–4 modos de exibição.
 */
export function FiltroRapido<T extends string>({
  opcoes,
  valor,
  onChange,
  ariaLabel,
  className,
}: {
  opcoes: readonly OpcaoFiltroRapido<T>[];
  valor: T;
  onChange: (v: T) => void;
  ariaLabel: string;
  className?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const { grupoRef, indicadorRef } = useIndicadorDeslizante<HTMLDivElement>({
    chave: valor,
    seletorAtivo: '[role="radio"][aria-checked="true"]',
  });

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const prox = (i + (e.key === "ArrowRight" ? 1 : -1) + opcoes.length) % opcoes.length;
    onChange(opcoes[prox].valor);
    refs.current[prox]?.focus();
  }

  return (
    <div ref={grupoRef} role="radiogroup" aria-label={ariaLabel} className={cn("relative flex flex-wrap gap-1.5", className)}>
      <span
        ref={indicadorRef}
        aria-hidden="true"
        className="indicador-deslizante rounded-full bg-segind opacity-0 [transition-duration:180ms]"
      />
      {opcoes.map((o, i) => {
        const ativo = o.valor === valor;
        return (
          <button
            key={o.valor}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={ativo}
            tabIndex={ativo ? 0 : -1}
            onClick={() => onChange(o.valor)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={cn(
              "relative z-[1] inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-full border px-[13px] text-apoio font-semibold transition-[color,border-color,background-color] duration-[180ms] ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acc",
              ativo
                ? "border-transparent bg-segind text-segtx [[data-indicador-pronto]>&]:bg-transparent"
                : "border-line2 bg-[var(--bg-surface)] text-[var(--text-strong)] hover:bg-surf2",
            )}
          >
            {o.label}
            {o.contagem != null && (
              <span className={cn("font-medium tabular-nums", ativo ? "opacity-80" : "text-[var(--text-muted)]")}>
                {o.contagem.toLocaleString("pt-BR")}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
