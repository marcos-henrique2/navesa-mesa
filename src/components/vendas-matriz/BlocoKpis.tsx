import type { ReactNode } from "react";
import { Info } from "lucide-react";
import { calcularDelta, type MetricasRecorte } from "@/lib/export/vendas-matriz/resumir-painel";
import { Tooltip } from "@/components/ui/Tooltip";
import { Kpi } from "@/components/ui/Kpi";
import { NumeroRolando } from "@/components/ui/NumeroRolando";
import { formatBRL, formatInt, cn } from "@/lib/utils";
import { DeltaMoM, fmtMargemPct, type ContextoComparacao } from "./formato";
import { LinkVerVendas, type AoFiltrarVendas } from "./comum";

export function InfoTooltip({ texto, rotulo }: { texto: string; rotulo: string }) {
  return (
    <Tooltip content={texto} ariaLabel={`Sobre ${rotulo}`} className="rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-700)]">
      <Info className="h-3.5 w-3.5 text-[var(--text-subtle)] opacity-70 hover:opacity-100" aria-hidden="true" />
    </Tooltip>
  );
}

function textoConsignadas(n: number): string {
  return `Vendas consignadas entram na contagem de vendas, mas ficam fora da margem e do ticket: o carro não era da Navesa, então não há lucro de estoque a medir. Neste mês: ${n} consignada${n === 1 ? "" : "s"}.`;
}

/**
 * Card de KPI da repaginada (peça `Kpi`): rótulo em caixa normal, número que conta na 1ª
 * visita da sessão e rola do antigo ao novo na troca de mês/recorte. O texto renderizado já
 * é o valor final (print e leitor de tela nunca veem número intermediário).
 */
function KpiCard({
  rotulo,
  tooltip,
  valor,
  formatar,
  contarDoZero,
  negativo = false,
  children,
}: {
  rotulo: string;
  tooltip: string;
  valor: number | null;
  formatar: (n: number | null) => string;
  contarDoZero: boolean;
  negativo?: boolean;
  children?: ReactNode;
}) {
  return (
    <Kpi
      tamanho="lg"
      rotulo={
        <>
          <span role="heading" aria-level={3}>
            {rotulo}
          </span>
          <InfoTooltip texto={tooltip} rotulo={rotulo} />
        </>
      }
      valor={
        <span className={cn(negativo && "text-neg")}>
          {valor == null ? formatar(null) : <NumeroRolando valor={valor} formatar={formatar} contarDoZero={contarDoZero} />}
        </span>
      }
      variacao={children}
      className="max-md:[&_.text-numero]:text-[1.5rem]"
    />
  );
}

function LinhaVs({ ctx, valor }: { ctx: ContextoComparacao; valor: string | null }) {
  if (valor == null || ctx.semBaseMes) return null;
  return (
    <p className="mt-0.5 text-rotulo tabular-nums text-[var(--text-muted)]">
      vs. {ctx.rotuloBase}: {valor}
    </p>
  );
}

function NotaConsignadas({ n, onFiltrar }: { n: number; onFiltrar?: AoFiltrarVendas }) {
  if (n < 1) return null;
  const texto = `${n} consignada${n === 1 ? "" : "s"} fora da margem`;
  return (
    <p className="mt-1 text-rotulo text-[var(--text-muted)]">
      {onFiltrar ? <LinkVerVendas qtd={n} descricao="consignadas" filtro={{ consig: "so" }} onFiltrar={onFiltrar} rotulo={texto} className="text-rotulo" /> : texto}
    </p>
  );
}

const NOTA_SO_CONSIGNADAS = "Todas as vendas do mês são consignadas — sem margem a calcular";

/** Bloco 1 — 4 KPIs do mês (Vendas, Margem R$, Margem %, Ticket médio). */
export function BlocoKpis({
  atual,
  anterior,
  ctx,
  onFiltrar,
  contarDoZero = false,
}: {
  atual: MetricasRecorte;
  anterior: MetricasRecorte;
  ctx: ContextoComparacao;
  onFiltrar?: AoFiltrarVendas;
  /** 1ª visita da sessão (`usePrimeiraVisita`): os números contam a partir do zero. */
  contarDoZero?: boolean;
}) {
  const motivo = `Não houve vendas em ${ctx.recorteAnterior}`;
  const motivoMargem = ctx.semBaseMes ? motivo : `Sem margem calculável em ${ctx.recorteAnterior}`;
  const ant = (v: number | null): number | null => (ctx.semBaseMes ? null : v);
  const soConsignadas = atual.qtd > 0 && atual.qtdComMargem === 0;
  const tooltipConsig = textoConsignadas(atual.qtdConsignadas);

  return (
    <section aria-label="Indicadores do mês" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <KpiCard
        rotulo="Vendas"
        tooltip="Total de usados vendidos pela Ford Aeroporto no mês, incluindo consignados e Auto Avaliar."
        valor={atual.qtd}
        formatar={(n) => formatInt(n)}
        contarDoZero={contarDoZero}
      >
        <DeltaMoM delta={calcularDelta(atual.qtd, ant(anterior.qtd), "valor")} motivoSemBase={motivo} />
        <LinhaVs ctx={ctx} valor={formatInt(anterior.qtd)} />
        <div className="mt-1">
          <LinkVerVendas qtd={atual.qtd} descricao="do mês" filtro={{}} onFiltrar={onFiltrar} rotulo="Ver todas" />
        </div>
      </KpiCard>

      <KpiCard rotulo="Margem gerencial" tooltip={tooltipConsig} valor={atual.margem} formatar={formatBRL} contarDoZero={contarDoZero} negativo={(atual.margem ?? 0) < 0}>
        {soConsignadas ? (
          <p className="mt-1 text-rotulo text-[var(--text-muted)]">{NOTA_SO_CONSIGNADAS}</p>
        ) : (
          <>
            <DeltaMoM delta={calcularDelta(atual.margem, ant(anterior.margem), "valor")} formato="money" motivoSemBase={motivoMargem} />
            <LinhaVs ctx={ctx} valor={anterior.margem == null ? null : formatBRL(anterior.margem)} />
            <NotaConsignadas n={atual.qtdConsignadas} onFiltrar={onFiltrar} />
          </>
        )}
      </KpiCard>

      <KpiCard rotulo="Margem %" tooltip={tooltipConsig} valor={atual.margemPct} formatar={fmtMargemPct} contarDoZero={contarDoZero} negativo={(atual.margemPct ?? 0) < 0}>
        {soConsignadas ? (
          <p className="mt-1 text-rotulo text-[var(--text-muted)]">{NOTA_SO_CONSIGNADAS}</p>
        ) : (
          <>
            <DeltaMoM delta={calcularDelta(atual.margemPct, ant(anterior.margemPct), "pontos")} motivoSemBase={motivoMargem} />
            <LinhaVs ctx={ctx} valor={anterior.margemPct == null ? null : fmtMargemPct(anterior.margemPct)} />
            <NotaConsignadas n={atual.qtdConsignadas} onFiltrar={onFiltrar} />
          </>
        )}
      </KpiCard>

      <KpiCard rotulo="Ticket médio" tooltip={tooltipConsig} valor={atual.ticket} formatar={formatBRL} contarDoZero={contarDoZero}>
        {soConsignadas ? (
          <p className="mt-1 text-rotulo text-[var(--text-muted)]">{NOTA_SO_CONSIGNADAS}</p>
        ) : (
          <>
            <DeltaMoM delta={calcularDelta(atual.ticket, ant(anterior.ticket), "valor")} formato="money" motivoSemBase={motivoMargem} />
            <LinhaVs ctx={ctx} valor={anterior.ticket == null ? null : formatBRL(anterior.ticket)} />
            <NotaConsignadas n={atual.qtdConsignadas} onFiltrar={onFiltrar} />
          </>
        )}
      </KpiCard>
    </section>
  );
}
