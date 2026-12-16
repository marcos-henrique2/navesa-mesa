"use client";

import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useIndicadorDeslizante } from "@/lib/hooks/useIndicadorDeslizante";

export type TabItem<T extends string> = { id: T; rotulo: string; contador?: ReactNode };

/**
 * Tablist ARIA (padrão de ImportarAutoAvaliar): roving tabindex, ←/→ circulam, Home/End vão
 * às pontas. Só o painel ATIVO existe no DOM — `aria-controls` aponta só pra ele.
 * Rolagem horizontal no celular (sem barra visível) com a aba ativa centralizada.
 * `onChange(id, viaTeclado)` — quem usa decide se foca o painel (só ao trocar por teclado).
 * A barrinha da aba ativa desliza entre as abas (200 ms; seca na montagem e no resize).
 */
export function Tabs<T extends string>({
  itens,
  ativa,
  onChange,
  ariaLabel,
  idBase,
  className,
}: {
  itens: readonly TabItem<T>[];
  ativa: T;
  onChange: (id: T, viaTeclado: boolean) => void;
  ariaLabel: string;
  idBase: string;
  className?: string;
}) {
  const refs = useRef<Map<T, HTMLButtonElement>>(new Map());
  const { grupoRef, indicadorRef } = useIndicadorDeslizante<HTMLDivElement>({
    chave: ativa,
    seletorAtivo: '[role="tab"][aria-selected="true"]',
    forma: "barra",
  });

  useEffect(() => {
    refs.current.get(ativa)?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [ativa]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const i = itens.findIndex((t) => t.id === ativa);
    const n = itens.length;
    const destino =
      e.key === "ArrowRight" ? itens[(i + 1) % n]
      : e.key === "ArrowLeft" ? itens[(i - 1 + n) % n]
      : e.key === "Home" ? itens[0]
      : e.key === "End" ? itens[n - 1]
      : undefined;
    if (!destino) return;
    e.preventDefault();
    onChange(destino.id, true);
    refs.current.get(destino.id)?.focus();
  }

  return (
    <div
      ref={grupoRef}
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      className={cn("relative flex gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden", className)}
    >
      {itens.map((t) => {
        const sel = t.id === ativa;
        return (
          <button
            key={t.id}
            ref={(el) => {
              if (el) refs.current.set(t.id, el);
              else refs.current.delete(t.id);
            }}
            type="button"
            role="tab"
            id={`${idBase}-tab-${t.id}`}
            aria-selected={sel}
            aria-controls={sel ? `${idBase}-painel-${t.id}` : undefined}
            tabIndex={sel ? 0 : -1}
            onClick={() => onChange(t.id, false)}
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 border-transparent px-3 py-2.5 text-sm font-semibold transition-colors duration-150 ease-out focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-acc",
              // Antes do JS posicionar a barrinha, a aba ativa usa a própria borda de baixo.
              sel ? "border-b-acc text-[var(--text-strong)] [[data-indicador-pronto]>&]:border-b-transparent" :"text-[var(--text-muted)] hover:text-[var(--text-strong)]",
            )}
          >
            {t.rotulo}
            {t.contador != null && (
              <span className="rounded-full border border-line2 bg-surf2 px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-[var(--text-strong)]">{t.contador}</span>
            )}
          </button>
        );
      })}
      {/* Depois das abas: fica por cima da borda transparente delas. top-auto/bottom-0 = rente embaixo. */}
      <span ref={indicadorRef} aria-hidden="true" className="indicador-deslizante top-auto bottom-0 h-0.5 rounded-full bg-acc opacity-0" />
    </div>
  );
}
