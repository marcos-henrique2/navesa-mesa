"use client";

import type { ReactNode } from "react";
import { ArrowRight, CalendarX2, AlertCircle, RefreshCw } from "lucide-react";
import type { FiltrosVendas } from "@/lib/export/vendas-matriz/filtrar-vendas";
import { cn, formatInt } from "@/lib/utils";

/** Callback do cross-filter: abre a aba Vendas com este filtro (substitui os anteriores). */
export type AoFiltrarVendas = (filtro: Partial<FiltrosVendas>) => void;

/**
 * "Ver N vendas →" — link explícito (não cartão clicável: os cartões têm tooltips e botão
 * dentro de botão é inválido). `qtd` é SEMPRE o número do cartão; o filtro aplicado devolve
 * essa mesma quantidade (testado em vendas-matriz-painel-fase2.test.ts).
 */
export function LinkVerVendas({
  qtd,
  descricao,
  filtro,
  onFiltrar,
  rotulo,
  className,
}: {
  qtd: number;
  /** "para pessoa jurídica" → aria-label "Ver as 20 vendas para pessoa jurídica". */
  descricao: string;
  filtro: Partial<FiltrosVendas>;
  onFiltrar?: AoFiltrarVendas;
  rotulo?: string;
  className?: string;
}) {
  if (!onFiltrar || qtd === 0) return null;
  const texto = rotulo ?? `Ver ${formatInt(qtd)} venda${qtd === 1 ? "" : "s"}`;
  return (
    <button
      type="button"
      onClick={() => onFiltrar(filtro)}
      aria-label={`Ver ${qtd === 1 ? "a venda" : `as ${formatInt(qtd)} vendas`} ${descricao}`}
      className={cn(
        "inline-flex items-center gap-1 rounded text-apoio font-semibold text-acc underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-acc",
        className,
      )}
    >
      {texto}
      <ArrowRight className="h-3 w-3" aria-hidden="true" />
    </button>
  );
}

export function Cartao({
  titulo,
  idTitulo,
  acoes,
  children,
  className,
}: {
  titulo: ReactNode;
  idTitulo: string;
  acoes?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      aria-labelledby={idTitulo}
      className={cn("rounded-superficie border border-line bg-[var(--bg-surface)] p-4 sm:p-5", className)}
    >
      <header className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <h2 id={idTitulo} className="flex items-center gap-1.5 text-secao font-bold text-[var(--text-strong)]">
          {titulo}
        </h2>
        {acoes && <div className="flex flex-wrap items-center gap-2">{acoes}</div>}
      </header>
      <div className="mt-3.5">{children}</div>
    </section>
  );
}

export function EstadoVazioMes({
  nomeMes,
  nomeMesAnterior,
  onVerAnterior,
}: {
  nomeMes: string;
  nomeMesAnterior: string;
  onVerAnterior: () => void;
}) {
  return (
    <div className="mx-auto max-w-lg rounded-superficie border border-line bg-[var(--bg-surface)] p-8 text-center">
      <CalendarX2 className="mx-auto h-10 w-10 text-[var(--text-subtle)]" aria-hidden="true" />
      <h3 className="mt-3 text-base font-semibold text-[var(--text-strong)]">Nenhuma venda de usado em {nomeMes}</h3>
      <p className="mt-1 text-sm text-[var(--text-muted)]">Se você esperava ver vendas aqui, confira o horário da última atualização acima.</p>
      <button
        type="button"
        onClick={onVerAnterior}
        className="mt-5 inline-flex min-h-10 items-center gap-2 rounded-controle border border-line2 bg-[var(--bg-surface)] px-4 text-corpo font-semibold text-[var(--text-strong)] transition-colors duration-[120ms] hover:bg-surf2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acc"
      >
        Ver {nomeMesAnterior}
      </button>
    </div>
  );
}

/** Erro só no cartão que depende dos dados do ano (o resto da aba continua). */
export function ErroNoCartao({ mensagem, detalhe, onRetry }: { mensagem: string; detalhe: string; onRetry: () => void }) {
  return (
    <div role="alert" className="rounded-controle border border-neg/40 bg-negbg p-4 text-sm">
      <p className="flex items-center gap-2 font-semibold text-[var(--text-strong)]">
        <AlertCircle className="h-4 w-4" aria-hidden="true" /> {mensagem}
      </p>
      <details className="mt-1 text-xs text-neg">
        <summary className="cursor-pointer">Detalhes técnicos</summary>
        <p className="mt-1 font-mono">{detalhe}</p>
      </details>
      <button
        type="button"
        onClick={onRetry}
        className="mt-3 inline-flex min-h-[30px] items-center gap-1.5 rounded-lg border border-accfill bg-accfill px-3 text-xs font-semibold text-white hover:bg-accfillh focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acc"
      >
        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Tentar de novo
      </button>
    </div>
  );
}

/** Fração → "12,3%" com sinal "−" tipográfico; `null` → "—". */
const NF_PCT = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export function fmtFrac(frac: number | null | undefined): string {
  if (frac == null || !Number.isFinite(frac)) return "—";
  const v = frac * 100;
  return `${v < 0 ? "−" : ""}${NF_PCT.format(Math.abs(v))}%`;
}

/** "R$ 300 mil" / "R$ 1,2 mi" — eixo de gráfico (o tooltip mostra o valor cheio). */
const NF_ABREV = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
export function fmtBRLAbrev(v: number): string {
  const a = Math.abs(v);
  const s = v < 0 ? "−" : "";
  if (a >= 1_000_000) return `${s}R$ ${NF_ABREV.format(a / 1_000_000)} mi`;
  if (a >= 1_000) return `${s}R$ ${NF_ABREV.format(a / 1_000)} mil`;
  return `${s}R$ ${NF_ABREV.format(a)}`;
}

/** Classe de valor negativo (sempre acompanhada do sinal "−" no texto). */
export const CLASSE_NEGATIVO = "text-neg";
