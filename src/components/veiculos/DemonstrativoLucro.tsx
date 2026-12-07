"use client";

/**
 * Demonstrativo do Lucro — decompõe linha a linha de onde sai o lucro.
 *
 * Usa SOMENTE valores reais que vêm do NBS pelo sync automático (a cada 2h) —
 * colunas `veiculos.custo_*` + `valoriza` + `custo_total` (cálculo oficial
 * PKG_MARKUP_VEIC). O PDF manual "Custos de Veículos em Estoque" (último upload
 * 21/10/2026) NÃO entra mais: mostrava números de outubro como se fossem de hoje.
 *
 * Estrutura:
 *   1. Preço de venda (ou o simulado no Simulador)
 *   2. LUCRO BRUTO = Preço − Aquisição (nota fábrica)
 *   3. Gastos operacionais do carro (Floor Plan, ADM, Despesas, etc.) — só ≠ 0
 *   4. Ganhos da fábrica (Valoriza = Ganhos Indiretos) — só ≠ 0
 *   5. LUCRO LÍQUIDO = Preço − Custo Total NBS
 *
 * Reconciliação (07/12/2026, 1125/1125 carros ao centavo): custo_total =
 * aquisição + gastos − Valoriza. Se algum carro não fechar, a diferença aparece
 * numa linha própria em vez de sumir.
 */

import { useMemo } from "react";
import { Calculator, Wrench, Banknote, Gift, Package, Briefcase, Landmark, UserSquare2, FileText, AlertTriangle, TrendingUp, RefreshCw, HelpCircle } from "lucide-react";
import type { VeiculoParsed } from "@/lib/parsers/nbs-xlsx";
import { useInventory } from "@/lib/store/inventory";
import { usePrecoSimulado } from "@/lib/store/simulador-preco";
import { cn, formatBRLCents } from "@/lib/utils";
import { Tooltip } from "@/components/ui/Tooltip";

export function DemonstrativoLucro({ veiculo }: { veiculo: VeiculoParsed }) {
  const { meta } = useInventory();

  // Preço efetivo: simulação em curso (se Simulador mexeu) ou preço do NBS.
  const precoSimulado = usePrecoSimulado(veiculo.chassi);
  const precoEfetivo = precoSimulado ?? veiculo.preco_venda;

  // Sem custo total ou sem preço → não dá pra demonstrar.
  if (veiculo.custo_total == null || precoEfetivo == null || precoEfetivo <= 0) return null;

  return (
    <DemonstrativoView
      veiculo={veiculo}
      custoTotal={veiculo.custo_total}
      precoEfetivo={precoEfetivo}
      precoSendoSimulado={precoSimulado != null && precoSimulado !== veiculo.preco_venda}
      atualizadoEm={meta?.data_geracao ?? null}
    />
  );
}

type Linha = { label: string; icon: React.ReactNode; valor: number };

function DemonstrativoView({
  veiculo,
  custoTotal,
  precoEfetivo,
  precoSendoSimulado,
  atualizadoEm,
}: {
  veiculo: VeiculoParsed;
  custoTotal: number;
  precoEfetivo: number;
  precoSendoSimulado: boolean;
  atualizadoEm: Date | null;
}) {
  const aquisicao = veiculo.valor_aquisicao ?? 0;

  // GASTOS OPERACIONAIS (não-aquisição, não-ganhos) — só ≠ 0.
  const gastosOperacionais = useMemo(() => {
    const todas: Linha[] = [
      { label: "Revisões", icon: <Wrench className="h-3.5 w-3.5" />, valor: veiculo.custo_revisoes },
      { label: "Floor Plan", icon: <Banknote className="h-3.5 w-3.5" />, valor: veiculo.custo_forplan },
      { label: "Acessórios", icon: <Package className="h-3.5 w-3.5" />, valor: veiculo.custo_acessorios },
      { label: "ADM", icon: <Briefcase className="h-3.5 w-3.5" />, valor: veiculo.custo_adm ?? 0 },
      { label: "Impostos", icon: <Landmark className="h-3.5 w-3.5" />, valor: veiculo.custo_impostos },
      { label: "Comissões", icon: <UserSquare2 className="h-3.5 w-3.5" />, valor: veiculo.custo_comissoes },
      { label: "Despesas Gerais", icon: <FileText className="h-3.5 w-3.5" />, valor: veiculo.custo_despesas_gerais },
    ];
    return todas.filter((l) => l.valor !== 0);
  }, [veiculo]);

  // GANHOS DA FÁBRICA (abatimentos) — só ≠ 0. Valoriza = Ganhos Indiretos (TIPO 11).
  const ganhosFabrica = useMemo<Linha[]>(
    () => (veiculo.valoriza !== 0
      ? [{ label: "Valoriza (Ganhos Indiretos)", icon: <Gift className="h-3.5 w-3.5" />, valor: veiculo.valoriza }]
      : []),
    [veiculo.valoriza],
  );

  // Diferença entre o custo total oficial e a soma das linhas (não deveria
  // existir — 0 em 1125/1125 hoje). Se aparecer, mostra em vez de esconder.
  const somaGastos = gastosOperacionais.reduce((s, l) => s + l.valor, 0);
  const somaGanhos = ganhosFabrica.reduce((s, l) => s + l.valor, 0);
  const naoDetalhado = custoTotal - (aquisicao + somaGastos - somaGanhos);
  const temNaoDetalhado = Math.abs(naoDetalhado) >= 0.01;

  // LUCRO BRUTO = Preço − Aquisição (margem crua, antes dos custos operacionais)
  const lucroBruto = precoEfetivo - aquisicao;
  const margemBrutaPct = precoEfetivo > 0 ? (lucroBruto / precoEfetivo) * 100 : 0;

  // LUCRO LÍQUIDO = Preço − Custo Total NBS (depois dos gastos e ganhos)
  const lucroLiquido = precoEfetivo - custoTotal;
  const margemLiquidaPct = precoEfetivo > 0 ? (lucroLiquido / precoEfetivo) * 100 : 0;

  // Carro ainda em estoque: impostos/comissões podem não ter sido lançados.
  const semImpostos = veiculo.custo_impostos === 0;
  const semComissoes = veiculo.custo_comissoes === 0;
  const podeAumentarCustosNaVenda = semImpostos || semComissoes;

  return (
    <section className="rounded-xl border border-[var(--border-soft)] bg-[var(--bg-surface)] shadow-[var(--shadow-sm)]">
      <header className="flex flex-wrap items-center gap-2 border-b border-[var(--border-soft)] px-5 py-3">
        <Calculator className="h-4 w-4 text-[var(--text-muted)]" />
        <h3 className="text-sm font-semibold text-[var(--text-strong)]">Demonstrativo do Lucro</h3>
        <span className="text-xs text-[var(--text-muted)]">— só valores reais do NBS (sync automático)</span>
        {precoSendoSimulado && (
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--brand-100)] px-2 py-0.5 text-[10px] font-semibold text-[var(--brand-800)] dark:bg-[var(--brand-900)]/40 dark:text-[var(--brand-300)]">
            🧮 simulação ativa
          </span>
        )}
        {atualizadoEm && (
          <span className="ml-auto inline-flex items-center gap-1 text-[10px] text-[var(--text-muted)]" title="Estoque sincronizado do NBS a cada 2h">
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            Sync NBS de {atualizadoEm.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
          </span>
        )}
      </header>

      <div className="space-y-3 p-5">
        {/* Preço de Venda */}
        <div className="flex items-baseline justify-between gap-2 border-b border-[var(--border-soft)] pb-2">
          <span className="text-sm font-semibold text-[var(--text-strong)]">Preço de Venda</span>
          <span className="text-lg font-bold tabular-nums text-[var(--text-strong)]">{formatBRLCents(precoEfetivo)}</span>
        </div>

        {/* Aquisição (única linha, sempre presente) */}
        <LinhaConta
          icon={<span className="text-sm">🛒</span>}
          label="Aquisição (Nota Fábrica)"
          valor={aquisicao}
          sinal="-"
          tom="neutro"
        />

        {/* LUCRO BRUTO — preço − aquisição */}
        <KpiLucro
          titulo="Lucro Bruto"
          subtitulo="Preço de Venda − Aquisição"
          valor={lucroBruto}
          margemPct={margemBrutaPct}
          tooltip="Lucro Bruto = Preço de Venda − Aquisição (Nota Fábrica). Mostra a margem 'crua' antes de descontar gastos operacionais do carro."
          destaque="medio"
        />

        {/* Gastos operacionais */}
        {gastosOperacionais.length > 0 && (
          <div>
            <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Gastos operacionais do carro
            </p>
            <div className="space-y-1">
              {gastosOperacionais.map((linha) => (
                <LinhaConta
                  key={linha.label}
                  icon={linha.icon}
                  label={linha.label}
                  valor={linha.valor}
                  sinal="-"
                  tom="neutro"
                />
              ))}
            </div>
          </div>
        )}

        {/* Ganhos da fábrica */}
        {ganhosFabrica.length > 0 && (
          <div>
            <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
              Ganhos da fábrica (abatem o custo)
            </p>
            <div className="space-y-1">
              {ganhosFabrica.map((linha) => (
                <LinhaConta
                  key={linha.label}
                  icon={linha.icon}
                  label={linha.label}
                  valor={linha.valor}
                  sinal="+"
                  tom="ganho"
                />
              ))}
            </div>
          </div>
        )}

        {temNaoDetalhado && (
          <LinhaConta
            icon={<HelpCircle className="h-3.5 w-3.5" />}
            label="Diferença não detalhada pelo NBS"
            valor={naoDetalhado}
            sinal="-"
            tom="neutro"
          />
        )}

        {/* LUCRO LÍQUIDO — preço − custo total */}
        <KpiLucro
          titulo="Lucro Líquido"
          subtitulo="Lucro Bruto − gastos + ganhos da fábrica"
          valor={lucroLiquido}
          margemPct={margemLiquidaPct}
          tooltip="Lucro Líquido = Preço de Venda − Custo Total NBS. Considera todos os custos REAIS lançados (Floor Plan, ADM, Impostos, Comissões, Despesas) e o abatimento do Valoriza (Ganhos Indiretos). NÃO inclui IR/CSLL sobre o lucro."
          destaque="forte"
        />

        {/* Aviso pra carros ainda em estoque */}
        {podeAumentarCustosNaVenda && (
          <div className="rounded-md border border-[var(--border-soft)] bg-[var(--bg-muted)]/40 px-3 py-2 text-[11px] text-[var(--text-body)]">
            <p className="inline-flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              <span className="font-medium text-[var(--text-strong)]">Esse carro ainda não fechou venda no NBS.</span>
            </p>
            <p className="mt-1 text-[var(--text-muted)]">
              {semImpostos && semComissoes && "Impostos e Comissões ainda não foram lançados — "}
              {semImpostos && !semComissoes && "Impostos ainda não foram lançados — "}
              {!semImpostos && semComissoes && "Comissões ainda não foram lançadas — "}
              quando a venda for registrada no NBS, esses valores entram e o Lucro Líquido vai cair. O sync do NBS atualiza sozinho a cada 2h.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

function KpiLucro({
  titulo,
  subtitulo,
  valor,
  margemPct,
  tooltip,
  destaque,
}: {
  titulo: string;
  subtitulo: string;
  valor: number;
  margemPct: number;
  tooltip: string;
  destaque: "medio" | "forte";
}) {
  const positivo = valor >= 0;
  const borda = destaque === "forte"
    ? (positivo ? "border-emerald-400 bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/50" : "border-red-400 bg-red-100 dark:border-red-800 dark:bg-red-950/50")
    : (positivo ? "border-emerald-300 bg-emerald-50 dark:border-emerald-900/60 dark:bg-emerald-950/30" : "border-red-300 bg-red-50 dark:border-red-900/60 dark:bg-red-950/30");
  const corTitulo = positivo ? "text-emerald-900 dark:text-emerald-200" : "text-red-900 dark:text-red-200";
  const corValor = destaque === "forte"
    ? (positivo ? "text-emerald-900 dark:text-emerald-200" : "text-red-900 dark:text-red-200")
    : (positivo ? "text-emerald-800 dark:text-emerald-300" : "text-red-800 dark:text-red-300");
  const tamValor = destaque === "forte" ? "text-2xl" : "text-xl";

  return (
    <div className={cn("flex items-baseline justify-between gap-2 rounded-lg border-2 px-3 py-2", borda)}>
      <span className="inline-flex flex-col gap-0.5">
        <span className="inline-flex items-center gap-1.5 text-sm font-bold uppercase tracking-wider">
          <TrendingUp className={cn("h-3.5 w-3.5", positivo ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400")} />
          <span className={corTitulo}>{titulo}</span>
          <Tooltip content={tooltip} side="top">
            <span className="text-[var(--text-subtle)] opacity-70 hover:opacity-100" aria-label={`Sobre ${titulo}`}>ⓘ</span>
          </Tooltip>
        </span>
        <span className="text-[10px] normal-case tracking-normal text-[var(--text-muted)]">{subtitulo}</span>
      </span>
      <div className="text-right">
        <p className={cn("font-bold tabular-nums", tamValor, corValor)}>{formatBRLCents(valor)}</p>
        <p className={cn("text-xs tabular-nums", corValor)}>
          {margemPct >= 0 ? "+" : ""}{margemPct.toFixed(2)}% sobre venda
        </p>
      </div>
    </div>
  );
}

function LinhaConta({
  icon,
  label,
  valor,
  sinal,
  tom,
}: {
  icon: React.ReactNode;
  label: string;
  valor: number;
  sinal: "+" | "-";
  tom: "neutro" | "ganho";
}) {
  const valorTom =
    tom === "ganho" ? "text-emerald-700 dark:text-emerald-400 font-medium"
      : "text-[var(--text-body)]";

  // Sinal efetivo: combina sinal convencional com sinal real (estornos, devoluções).
  const valorAbs = Math.abs(valor);
  const sinalConvencional = sinal === "+" ? 1 : -1;
  const sinalReal = valor >= 0 ? 1 : -1;
  const sinalEfetivo = sinalConvencional * sinalReal >= 0 ? "+" : "−";

  return (
    <div className="flex items-center justify-between gap-3 text-xs">
      <span className="inline-flex items-center gap-1.5 text-[var(--text-body)]">
        {icon}
        <span>{label}</span>
      </span>
      <span className={cn("tabular-nums", valorTom)}>
        {sinalEfetivo} {formatBRLCents(valorAbs)}
      </span>
    </div>
  );
}
