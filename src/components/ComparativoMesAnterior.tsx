"use client";

import { useMemo } from "react";
import { useInventory } from "@/lib/store/inventory";
import { agregarMargem } from "@/lib/analytics/margem";
import { formatBRL, formatInt, formatDecimal } from "@/lib/utils";
import type { DirecaoUp } from "@/components/ui/KpiDelta";
import { vendasPorMes } from "@/lib/visao/visao-geral";
import { GraficoColunas, LinhaDica } from "@/components/visao/GraficoColunas";
import { Variacao, comSinal } from "@/components/visao/Variacao";

type CardFormat = "money" | "int" | "pct";

type Comparacao = {
  label: string;
  atual: number;
  anterior: number;
  delta: number;
  deltaPct: number;
  format: CardFormat;
  // "good" = subida boa (vendas, margem); "bad" = subida ruim (capital travado, dias)
  direcaoUp: DirecaoUp;
};

function periodoMes(d: Date): { ini: Date; fim: Date } {
  const ini = new Date(d.getFullYear(), d.getMonth(), 1, 0, 0, 0, 0);
  const fim = new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59, 999);
  return { ini, fim };
}

function nomeMes(d: Date): string {
  return d.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
}

export function ComparativoMesAnterior({ crescer = false }: { crescer?: boolean }) {
  const { vendas, custosPorPlaca, isHydrated } = useInventory();

  const dados = useMemo(() => {
    if (vendas.length === 0) return null;

    // Mês mais recente com vendas vira "atual"
    const datas = vendas
      .map((v) => v.data_venda)
      .filter((d): d is Date => d != null);
    if (datas.length === 0) return null;
    const maisRecente = new Date(Math.max(...datas.map((d) => d.getTime())));

    const atual = periodoMes(maisRecente);
    const anteriorRef = new Date(maisRecente.getFullYear(), maisRecente.getMonth() - 1, 15);
    const anterior = periodoMes(anteriorRef);

    const vendasAtual = vendas.filter(
      (v) => v.data_venda && v.data_venda >= atual.ini && v.data_venda <= atual.fim,
    );
    const vendasAnterior = vendas.filter(
      (v) => v.data_venda && v.data_venda >= anterior.ini && v.data_venda <= anterior.fim,
    );

    if (vendasAnterior.length === 0) return null; // sem base de comparação

    const aggAtual = agregarMargem(vendasAtual, custosPorPlaca);
    const aggAnterior = agregarMargem(vendasAnterior, custosPorPlaca);

    function build(
      label: string,
      atualVal: number,
      anteriorVal: number,
      format: CardFormat,
      direcaoUp: DirecaoUp,
    ): Comparacao {
      const delta = atualVal - anteriorVal;
      const deltaPct = anteriorVal !== 0 ? (delta / Math.abs(anteriorVal)) * 100 : 0;
      return { label, atual: atualVal, anterior: anteriorVal, delta, deltaPct, format, direcaoUp };
    }

    const ticketAtual = vendasAtual.length > 0 ? aggAtual.valor / vendasAtual.length : 0;
    const ticketAnterior = vendasAnterior.length > 0 ? aggAnterior.valor / vendasAnterior.length : 0;

    return {
      maisRecente,
      meses: vendasPorMes(vendas, custosPorPlaca, 6),
      labelAtual: nomeMes(maisRecente),
      labelAnterior: nomeMes(anteriorRef),
      qtAtual: vendasAtual.length,
      qtAnterior: vendasAnterior.length,
      cards: [
        build("Vendas", vendasAtual.length, vendasAnterior.length, "int", "good"),
        build("Faturamento", aggAtual.valor, aggAnterior.valor, "money", "good"),
        build("Margem NBS", aggAtual.margem, aggAnterior.margem, "money", "good"),
        build("Ticket médio", ticketAtual, ticketAnterior, "money", "good"),
      ],
    };
  }, [vendas, custosPorPlaca]);

  if (!isHydrated || !dados) return null;

  const maxQt = Math.max(1, ...dados.meses.map((m) => m.qt)) * 1.08;
  const hoje = new Date();
  const ultimo = dados.meses[dados.meses.length - 1];
  // Mês da venda mais recente ainda em curso = barra parcial (como o "dez*" do protótipo).
  const parcial = ultimo != null && ultimo.ano === hoje.getFullYear() && ultimo.mes === hoje.getMonth();
  const ateDia = dados.maisRecente.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });

  return (
    <section aria-labelledby="h-comparativo" className="rounded-superficie border border-line bg-[var(--bg-surface)] p-5">
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2.5">
        <h2 id="h-comparativo" className="text-secao font-bold text-[var(--text-strong)]">Comparativo mensal</h2>
        <p className="text-apoio text-[var(--text-muted)]">
          {maiuscula(dados.labelAtual)} ({formatInt(dados.qtAtual)} vendas) × {maiuscula(dados.labelAnterior)} (
          {formatInt(dados.qtAnterior)} vendas)
        </p>
      </div>

      <div className="grid items-end gap-6 lg:grid-cols-2">
        <div className="grid grid-cols-2 gap-3 max-[480px]:grid-cols-1">
          {dados.cards.map((c) => (
            <CardComparativo key={c.label} c={c} mesAnterior={dados.labelAnterior} />
          ))}
        </div>
        {dados.meses.length > 0 && (
          <div>
            <p className="mb-2 flex flex-wrap justify-between gap-2 text-apoio">
              <span className="font-semibold text-[var(--text-strong)]">Vendas por mês</span>
              {parcial && <span className="text-[var(--text-muted)]">* {ultimo.rotulo} parcial até {ateDia}</span>}
            </p>
            <GraficoColunas
              rotulo="Vendas por mês"
              altura={132}
              crescer={crescer}
              colunas={dados.meses.map((m, i) => {
                const eUltimo = i === dados.meses.length - 1;
                return {
                  chave: `${m.ano}-${m.mes}`,
                  proporcao: m.qt / maxQt,
                  rotuloValor: formatInt(m.qt),
                  rotuloEixo: `${m.rotulo}${eUltimo && parcial ? "*" : ""}`,
                  cor: eUltimo ? "var(--accfill)" : "var(--acc3)",
                  ariaLabel: `${m.rotulo} de ${m.ano}: ${formatInt(m.qt)} vendas, faturamento ${formatBRL(m.faturamento)}`,
                  dica: (
                    <>
                      <b>
                        {m.rotulo}/{m.ano}
                        {eUltimo && parcial ? ` (até ${ateDia})` : ""}
                      </b>
                      <LinhaDica rotulo="Vendas" valor={formatInt(m.qt)} />
                      <LinhaDica rotulo="Faturamento" valor={formatBRL(m.faturamento)} />
                    </>
                  ),
                };
              })}
            />
          </div>
        )}
      </div>
    </section>
  );
}

function CardComparativo({ c, mesAnterior }: { c: Comparacao; mesAnterior: string }) {
  function fmt(v: number): string {
    if (c.format === "money") return formatBRL(v);
    if (c.format === "pct") return `${formatDecimal(v, 1)}%`;
    return formatInt(v);
  }
  // "novembro de 2026" → "Novembro"
  const mes = maiuscula(mesAnterior.split(" ")[0]);
  const delta = c.direcaoUp === "good" ? c.delta : -c.delta;

  return (
    <div className="rounded-controle bg-surf2 px-3.5 py-3">
      <p className="text-[12.5px] font-semibold text-[var(--text-muted)]">{c.label}</p>
      <p className="mt-0.5 text-[1.25rem] font-bold tracking-[-0.015em] text-[var(--text-strong)] tabular-nums">{fmt(c.atual)}</p>
      <p className="text-[12.5px] text-[var(--text-muted)]">
        {mes}: {fmt(c.anterior)} ·{" "}
        <Variacao delta={delta} className="align-middle">
          {comSinal(c.deltaPct, (v) => `${formatDecimal(v, 1)}%`)}
          <span className="font-medium opacity-80">({comSinal(c.delta, fmt)})</span>
        </Variacao>
      </p>
    </div>
  );
}

/** "dezembro de 2026" → "Dezembro de 2026" (só a 1ª letra; `capitalize` do CSS faria "De"). */
function maiuscula(t: string): string {
  return t.charAt(0).toUpperCase() + t.slice(1);
}
