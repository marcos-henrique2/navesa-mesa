"use client";

/**
 * Card "Últimos N dias" — mostra resumo das vendas recentes do dataset.
 *
 * Usado no dashboard pra dar a leitura rápida de "como tá a operação
 * nessa semana". Compara com a semana imediatamente anterior.
 */

import { useMemo } from "react";
import { useInventory } from "@/lib/store/inventory";
import { resumoUltimosDias } from "@/lib/analytics/ultimos-dias";
import { formatBRL, formatInt, formatDecimal } from "@/lib/utils";
import { NumeroRolando } from "@/components/ui/NumeroRolando";
import { Variacao, comSinal } from "@/components/visao/Variacao";

const MESES_PT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

function fmtDataCurta(d: Date): string {
  return `${d.getDate()}/${MESES_PT[d.getMonth()]}`;
}

export function UltimosDiasCard({ dias = 7, contarDoZero = false }: { dias?: number; contarDoZero?: boolean }) {
  const { vendas, custosPorPlaca } = useInventory();
  const resumo = useMemo(
    () => resumoUltimosDias(vendas, custosPorPlaca, dias),
    [vendas, custosPorPlaca, dias],
  );

  // Sem vendas no dataset → não renderiza
  if (!resumo) return null;

  return (
    <section aria-labelledby="h-ultimos" className="rounded-superficie border border-line bg-[var(--bg-surface)]">
      <header className="flex flex-wrap items-baseline justify-between gap-x-2.5 gap-y-1 px-5 pt-4">
        <h2 id="h-ultimos" className="text-secao font-bold text-[var(--text-strong)]">
          Últimos {dias} dias{" "}
          <span className="text-apoio font-normal text-[var(--text-muted)]">
            {fmtDataCurta(resumo.inicio)} a {fmtDataCurta(resumo.fim)}
          </span>
        </h2>
        {resumo.vsAnterior && (
          <span className="text-apoio text-[var(--text-muted)]">vs. os {dias} dias anteriores</span>
        )}
      </header>

      <div className="grid grid-cols-4 max-lg:grid-cols-2 max-[480px]:grid-cols-1 [&>div]:px-5 [&>div]:py-4 [&>div+div]:border-l [&>div+div]:border-line max-lg:[&>div:nth-child(3)]:border-l-0 max-lg:[&>div:nth-child(n+3)]:border-t max-[480px]:[&>div+div]:border-l-0 max-[480px]:[&>div+div]:border-t">
        <Kpi
          label="Vendas"
          valor={resumo.qt}
          formatar={formatInt}
          contarDoZero={contarDoZero}
          deltaAbs={resumo.vsAnterior?.qt.abs ?? null}
          deltaPct={resumo.vsAnterior?.qt.pct ?? null}
          formatDelta={(v) => comSinal(v, formatInt)}
        />
        <Kpi
          label="Faturamento"
          valor={resumo.faturamento}
          formatar={formatBRL}
          contarDoZero={contarDoZero}
          deltaAbs={resumo.vsAnterior?.faturamento.abs ?? null}
          deltaPct={resumo.vsAnterior?.faturamento.pct ?? null}
          formatDelta={(v) => comSinal(v, formatBRL)}
        />
        <Kpi
          label="Margem NBS"
          valor={resumo.margem}
          formatar={formatBRL}
          contarDoZero={contarDoZero}
          deltaAbs={resumo.vsAnterior?.margem.abs ?? null}
          deltaPct={resumo.vsAnterior?.margem.pct ?? null}
          formatDelta={(v) => comSinal(v, formatBRL)}
        />
        <Kpi
          label="Ticket médio"
          valor={resumo.ticketMedio}
          formatar={formatBRL}
          contarDoZero={contarDoZero}
          sub={`Margem ${formatDecimal(resumo.margemPct, 2)}%`}
          deltaAbs={null}
          deltaPct={null}
          formatDelta={() => ""}
        />
      </div>
    </section>
  );
}

function Kpi({
  label,
  valor,
  formatar,
  contarDoZero,
  sub,
  deltaAbs,
  deltaPct,
  formatDelta,
}: {
  label: string;
  valor: number;
  formatar: (n: number) => string;
  contarDoZero: boolean;
  sub?: string;
  deltaAbs: number | null;
  deltaPct: number | null;
  formatDelta: (v: number) => string;
}) {
  const ehZero = deltaAbs != null && Math.abs(deltaAbs) < 0.005;

  return (
    <div>
      <p className="text-[12.5px] font-semibold text-[var(--text-muted)]">{label}</p>
      <p className="mt-0.5 text-[1.375rem] font-bold leading-tight tracking-[-0.02em] text-[var(--text-strong)]">
        <NumeroRolando valor={valor} formatar={formatar} contarDoZero={contarDoZero} />
      </p>
      {sub && <p className="mt-0.5 text-[12.5px] text-[var(--text-muted)]">{sub}</p>}
      {deltaAbs != null && !ehZero && (
        <p className="mt-0.5 text-[12.5px]">
          <Variacao delta={deltaAbs}>
            {formatDelta(deltaAbs)}
            {deltaPct != null && Math.abs(deltaPct) >= 0.1 && (
              <span className="font-medium opacity-80">({deltaPct >= 0 ? "+" : "−"}{formatDecimal(Math.abs(deltaPct), 1)}%)</span>
            )}
          </Variacao>
        </p>
      )}
    </div>
  );
}
