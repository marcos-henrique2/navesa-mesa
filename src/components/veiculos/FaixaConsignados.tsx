"use client";

import { Handshake } from "lucide-react";
import { cn, formatBRL, formatInt } from "@/lib/utils";
import type { ResumoConsignados } from "@/lib/veiculos/consignados-estoque";

/**
 * Faixa "Consignados" abaixo dos 3 cards do Estoque (variação B do mockup aprovado, 17/12/2026,
 * SEM a parte de vendidos — vendidos ficam na aba Vendas). Respeita só o filtro de loja.
 * "Ver só consignados" liga o filtro "Consignado: Só consignados"; ligado, vira "Mostrar todos".
 */
export function FaixaConsignados({
  resumo,
  soConsignados,
  onAlternar,
  controla,
}: {
  resumo: ResumoConsignados;
  soConsignados: boolean;
  onAlternar: () => void;
  /** id da tabela que o botão filtra (aria-controls). */
  controla?: string;
}) {
  return (
    <section
      aria-label="Consignados"
      className="flex flex-wrap items-center gap-x-7 gap-y-2.5 rounded-superficie border border-l-4 border-line border-l-cons bg-[var(--bg-surface)] px-[18px] py-3"
    >
      <span className="flex items-center gap-1.5 text-xs font-bold text-cons">
        <Handshake className="h-4 w-4" aria-hidden="true" /> Consignados
      </span>
      <span className="flex items-baseline gap-2">
        <span className="text-xl font-bold tabular-nums tracking-[-0.02em] text-[var(--text-strong)]">{formatInt(resumo.qt)}</span>
        <span className="text-[13px] text-[var(--text-muted)]">
          em estoque
          {resumo.qt > 0 && (
            <>
              {" · "}
              <b className="font-semibold tabular-nums text-[var(--text-strong)]">{formatBRL(resumo.rs)}</b>
              {` · ${formatInt(resumo.realQt)} real, ${formatInt(resumo.prepQt)} em prep.`}
            </>
          )}
        </span>
      </span>
      <span className="w-full sm:ml-auto sm:w-auto">
        {resumo.qt > 0 || soConsignados ? (
          <button
            type="button"
            onClick={onAlternar}
            aria-pressed={soConsignados}
            aria-controls={controla}
            className={cn(
              "inline-flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-md border border-consline px-3 text-[13px] font-semibold text-cons transition-colors hover:bg-consbg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cons sm:w-auto print:hidden",
              soConsignados && "bg-consbg",
            )}
          >
            {soConsignados ? "Mostrar todos" : "Ver só consignados"}
          </button>
        ) : (
          <span className="text-[13px] text-[var(--text-muted)]">Nenhum consignado no estoque agora.</span>
        )}
      </span>
    </section>
  );
}
