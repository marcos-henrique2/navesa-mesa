"use client";

import { useRef, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";
import { useIndicadorDeslizante } from "@/lib/hooks/useIndicadorDeslizante";

export type SegmentedOpcao<T extends string> = { valor: T; label: string };

/**
 * Toggle segmentado (radiogroup). Setas ←/→ trocam a opção e movem o foco; só a opção
 * marcada fica na ordem de Tab (roving tabindex). A pílula da opção marcada desliza entre as
 * opções (200 ms; seca na montagem, no resize e com menos movimento).
 */
export function SegmentedToggle<T extends string>({
  opcoes,
  valor,
  onChange,
  ariaLabel,
  className,
}: {
  opcoes: readonly SegmentedOpcao<T>[];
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
    <div
      ref={grupoRef}
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn("relative inline-flex rounded-full border border-line2 bg-[var(--bg-surface)] p-[3px]", className)}
    >
      <span ref={indicadorRef} aria-hidden="true" className="indicador-deslizante rounded-full bg-segind opacity-0" />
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
              "relative z-[1] min-h-7 whitespace-nowrap rounded-full px-[11px] text-xs font-semibold transition-colors duration-200 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acc",
              // Antes do JS posicionar a pílula, a opção marcada pinta o próprio fundo.
              ativo ? "bg-segind text-segtx [[data-indicador-pronto]>&]:bg-transparent" :"text-[var(--text-muted)] hover:text-[var(--text-strong)]",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
