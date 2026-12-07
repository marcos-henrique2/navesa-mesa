import type { VeiculoParsed } from "@/lib/parsers/tipos-nbs";

/**
 * View-model do card `ComposicaoCustosEstoque` (detalhe de um carro em estoque).
 *
 * SEM `bonus`/`ganhos_indiretos` — ambos removidos de propósito: `bonus` é
 * campo morto (sempre 0, nunca preenchido por nenhuma fonte); `ganhos_indiretos`
 * é o mesmo abatimento financeiro que `Valoriza` (bônus Ford) — a linha própria
 * de Valoriza (fonte ao vivo, `veiculo.valoriza`) já cobre esse abatimento.
 */
export type CustoEstoqueView = {
  nota_fabrica: number;
  revisoes: number;
  forplan: number;
  holdback: number;
  acessorios: number;
  adm: number;
  impostos: number;
  comissoes: number;
  desp_gerais: number;
  custo_total: number;
  tabela: number;
  lucro_bruto: number;
  dias_patio: number;
};

/**
 * Monta o view-model do card de composição de custos pra um carro em estoque.
 *
 * FONTE ÚNICA: cálculo oficial NBS (PKG_MARKUP_VEIC.CALCULAR_MARKUP_ESTOQUE,
 * sync Oracle a cada 2h — ver docs/sync-custos-markup-acesso.md), já gravado em
 * `veiculos.custo_*`. Reconciliação 07/12/2026: custo_total = aquisição +
 * Floor Plan + Revisões + Despesas Gerais + Impostos + Comissões + ADM +
 * Acessórios − Valoriza bate ao centavo em 1125/1125 carros do estoque.
 *
 * O PDF manual "Custos de Veículos em Estoque" (tabela
 * `custos_estoque_detalhado`, último upload 21/10/2026) NÃO é mais usado aqui:
 * ele nunca mais será atualizado e mostrava números de outubro como se fossem
 * de hoje. HoldBack/Acessórios/ADM vêm do sync mesmo quando 0.
 *
 * Retorna `null` quando o sync ainda não tem custo_total/preço pra esse carro.
 */
export function montarCustoEstoqueView(veiculo: VeiculoParsed): CustoEstoqueView | null {
  if (veiculo.custo_total == null || veiculo.preco_venda == null) return null;
  return {
    nota_fabrica: veiculo.valor_aquisicao ?? 0,
    revisoes: veiculo.custo_revisoes,
    forplan: veiculo.custo_forplan,
    holdback: veiculo.custo_holdback,
    acessorios: veiculo.custo_acessorios,
    adm: veiculo.custo_adm ?? 0,
    impostos: veiculo.custo_impostos,
    comissoes: veiculo.custo_comissoes,
    desp_gerais: veiculo.custo_despesas_gerais,
    custo_total: veiculo.custo_total,
    tabela: veiculo.preco_venda,
    lucro_bruto: veiculo.preco_venda - veiculo.custo_total,
    dias_patio: veiculo.dias_patio ?? 0,
  };
}
