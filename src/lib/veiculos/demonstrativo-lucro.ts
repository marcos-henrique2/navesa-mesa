import type { VeiculoParsed } from "@/lib/parsers/nbs-xlsx";

/**
 * Decomposição do custo de um carro em estoque pro Demonstrativo do Lucro —
 * só colunas do sync NBS (`veiculos.custo_*`, `valoriza`, `custo_total`).
 *
 * Toda a aritmética é em CENTAVOS INTEIROS (Math.round(x*100) por termo): em
 * float, uma diferença real de R$ 0,01 vira 0,00999… e um `>= 0.01` a escondia.
 */

export type ChaveGasto = "revisoes" | "forplan" | "acessorios" | "adm" | "impostos" | "comissoes" | "desp_gerais";
export type ChaveGanho = "valoriza" | "holdback";

export type LinhaCentavos<K extends string> = { chave: K; centavos: number };

export type DecomposicaoCusto = {
  aquisicaoCentavos: number;
  /** Só linhas ≠ 0, na ordem de exibição. */
  gastos: LinhaCentavos<ChaveGasto>[];
  /** Abatimentos (positivos = reduzem o custo). Só ≠ 0. */
  ganhos: LinhaCentavos<ChaveGanho>[];
  custoTotalCentavos: number;
  /** custo_total − (aquisição + gastos − ganhos). 0 quando fecha ao centavo. */
  naoDetalhadoCentavos: number;
};

export const centavos = (x: number | null | undefined): number => Math.round((x ?? 0) * 100);

export function decomporCustoEstoque(v: VeiculoParsed, custoTotal: number): DecomposicaoCusto {
  const gastosTodos: LinhaCentavos<ChaveGasto>[] = [
    { chave: "revisoes", centavos: centavos(v.custo_revisoes) },
    { chave: "forplan", centavos: centavos(v.custo_forplan) },
    { chave: "acessorios", centavos: centavos(v.custo_acessorios) },
    { chave: "adm", centavos: centavos(v.custo_adm) },
    { chave: "impostos", centavos: centavos(v.custo_impostos) },
    { chave: "comissoes", centavos: centavos(v.custo_comissoes) },
    { chave: "desp_gerais", centavos: centavos(v.custo_despesas_gerais) },
  ];
  const ganhosTodos: LinhaCentavos<ChaveGanho>[] = [
    { chave: "valoriza", centavos: centavos(v.valoriza) },
    // HoldBack: sempre 0 no sync hoje (não entra no custo_total oficial). Se um
    // dia vier ≠ 0 e o NBS não abater, a diferença aparece em naoDetalhado.
    { chave: "holdback", centavos: centavos(v.custo_holdback) },
  ];
  const gastos = gastosTodos.filter((l) => l.centavos !== 0);
  const ganhos = ganhosTodos.filter((l) => l.centavos !== 0);
  const aquisicaoCentavos = centavos(v.valor_aquisicao);
  const custoTotalCentavos = centavos(custoTotal);
  const soma =
    aquisicaoCentavos +
    gastos.reduce((s, l) => s + l.centavos, 0) -
    ganhos.reduce((s, l) => s + l.centavos, 0);
  return { aquisicaoCentavos, gastos, ganhos, custoTotalCentavos, naoDetalhadoCentavos: custoTotalCentavos - soma };
}
