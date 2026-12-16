"use client";

import { Kpi, type TomKpi } from "@/components/ui/Kpi";
import { useIndicadorDeslizante } from "@/lib/hooks/useIndicadorDeslizante";
import { cn, formatBRL, formatInt } from "@/lib/utils";
import {
  apoioCardEstoque,
  dicaCardEstoque,
  ordemCardsEstoque,
  rotuloCardEstoque,
  valoresCardEstoque,
  type KpisEstoque,
  type SituacaoEstoque,
} from "@/lib/veiculos/layout-estoque";

const TOM: Record<SituacaoEstoque, TomKpi> = { all: "acc", real: "pos", prep: "warn" };
const COR_ANEL: Record<SituacaoEstoque, string> = { all: "var(--acc)", real: "var(--pos)", prep: "var(--warnbar)" };

/**
 * Cards de total do Estoque (layout novo): Total → Estoque real → Em preparação, na ordem dos
 * botões "Tudo / Só estoque real / Só preparação". Clicar num card troca a situação (o mesmo
 * `statusFiltro` dos botões). UM anel só desliza até o card ativo (220 ms, `.kring` em
 * globals.css); seco na montagem, no resize e com menos movimento. Os números NÃO rolam.
 */
export function EstoqueKpis({
  kpis,
  status,
  onStatus,
  controla,
}: {
  kpis: KpisEstoque;
  status: SituacaoEstoque;
  onStatus: (s: SituacaoEstoque) => void;
  /** id da tabela que os cards filtram (aria-controls). */
  controla?: string;
}) {
  const { grupoRef, indicadorRef } = useIndicadorDeslizante<HTMLDivElement>({
    chave: status,
    seletorAtivo: '[aria-pressed="true"]',
  });

  return (
    <div ref={grupoRef} className="relative grid gap-4 md:grid-cols-3" role="group" aria-label="Situação do estoque">
      {ordemCardsEstoque("novo").map((s) => {
        const ativo = s === status;
        const { rs, qt } = valoresCardEstoque(s, kpis);
        return (
          <Kpi
            key={s}
            tom={TOM[s]}
            rotulo={rotuloCardEstoque(s, "novo")}
            valor={formatBRL(rs)}
            apoio={apoioCardEstoque(s, formatInt(qt))}
            onClick={() => {
              if (!ativo) onStatus(s);
            }}
            ativo={ativo}
            semAnelProprio
            controla={controla}
            dica={dicaCardEstoque(s, ativo)}
            className={cn(
              "transition-[opacity,transform,background-color] duration-[220ms] ease-in-out active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100",
              !ativo && "opacity-[0.72] print:opacity-100 [@media(hover:hover)_and_(pointer:fine)]:hover:opacity-90",
            )}
          />
        );
      })}
      <span
        ref={indicadorRef}
        aria-hidden="true"
        className="indicador-deslizante kring opacity-0"
        style={{ color: COR_ANEL[status] }}
      />
    </div>
  );
}

/**
 * Cards do layout ANTERIOR (chave de reversão): mesma ordem (Real → Preparação → Total),
 * rótulos e arrumação de antes, não clicáveis. Cores e fonte já são as do tema novo.
 * Sai no PR 4c.
 */
export function EstoqueKpisAnterior({ kpis, status }: { kpis: KpisEstoque; status: SituacaoEstoque }) {
  const tons = {
    real: { bg: "from-green-50 to-[var(--bg-surface)] dark:from-green-950/20", bar: "bg-green-500", text: "text-green-700 dark:text-green-400" },
    prep: { bg: "from-amber-50 to-[var(--bg-surface)] dark:from-amber-950/20", bar: "bg-amber-500", text: "text-amber-700 dark:text-amber-400" },
    all: { bg: "from-[var(--brand-50)] to-[var(--bg-surface)] dark:from-[var(--brand-950)]/20", bar: "bg-[var(--brand-600)]", text: "text-[var(--brand-700)] dark:text-[var(--brand-400)]" },
  } as const;
  return (
    <div className="grid gap-4 md:grid-cols-3">
      {ordemCardsEstoque("anterior").map((s) => {
        const t = tons[s];
        const { rs, qt } = valoresCardEstoque(s, kpis);
        return (
          <div
            key={s}
            className={cn(
              "relative overflow-hidden rounded-xl border border-[var(--border-soft)] bg-gradient-to-br p-4 shadow-[var(--shadow-sm)] transition",
              t.bg,
              status === s && "ring-1 ring-[var(--brand-500)] shadow-md",
            )}
          >
            <div className={cn("absolute left-0 top-0 h-full w-1", t.bar)} />
            <p className={cn("text-[11px] font-semibold uppercase tracking-wider", t.text)}>{rotuloCardEstoque(s, "anterior")}</p>
            <p className="mt-1 text-xl font-bold tabular-nums tracking-tight text-[var(--text-strong)]">{formatBRL(rs)}</p>
            <p className="text-[11px] text-[var(--text-muted)]">{apoioCardEstoque(s, formatInt(qt))}</p>
          </div>
        );
      })}
    </div>
  );
}
