"use client";

import { useMemo } from "react";
import { useInventory } from "@/lib/store/inventory";
import { calcularParticipacaoLojas } from "@/lib/analytics/participacao-lojas";
import { cn, formatInt, formatDecimal } from "@/lib/utils";
import estilos from "@/components/visao/visao.module.css";

export function ParticipacaoLojas({ crescer = false }: { crescer?: boolean }) {
  const { vendas, lojas } = useInventory();

  const participacao = useMemo(() => calcularParticipacaoLojas(vendas, lojas), [vendas, lojas]);

  if (participacao.length === 0) return null;

  return (
    <section aria-labelledby="h-participacao" className="rounded-superficie border border-line bg-[var(--bg-surface)] p-5">
      <div className="mb-3.5">
        <h2 id="h-participacao" className="text-secao font-bold text-[var(--text-strong)]">Participação de vendas por loja</h2>
        <p className="mt-0.5 text-apoio text-[var(--text-muted)]">% sobre o total de vendas do período</p>
      </div>

      <div className="grid gap-3">
        {participacao.map((p) => (
          <div key={p.cod ?? "nao-identificado"} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2.5 gap-y-1 text-[13.5px]">
            <span className="font-semibold text-[var(--text-strong)]">{p.loja}</span>
            <span className="text-[var(--text-muted)] tabular-nums">
              {formatInt(p.qt)} venda{p.qt === 1 ? "" : "s"} · <span className="font-semibold text-[var(--text-strong)]">{formatDecimal(p.pct, 1)}%</span>
            </span>
            <span className="col-span-full h-2 overflow-hidden rounded-[4px] bg-surf2">
              <span
                className={cn(
                  "block h-full rounded-[4px] transition-[width] duration-300 ease-out",
                  p.cod === null ? "bg-[var(--text-subtle)]" : "bg-accfill",
                  crescer && estilos.cresceX,
                )}
                style={{ width: `${Math.min(p.pct, 100)}%` }}
              />
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
