/**
 * Mapper PURO `CustoEstoqueDetalhado` → linha de `custos_estoque_detalhado`.
 * Só escrita (upload do PDF de markup): a tabela não é mais lida pelas telas
 * nem pelo cérebro — carro em estoque usa as colunas do sync NBS.
 */
import type { CustoEstoqueDetalhado } from "@/lib/parsers/nbs-custos-estoque-pdf";

export function custoEstoqueToRow(c: CustoEstoqueDetalhado, codEmpresa: number | null): Record<string, unknown> {
  return {
    placa: c.placa,
    cod_empresa: codEmpresa,
    modelo: c.modelo,
    dias_patio: c.dias_patio,
    nota_fabrica: c.nota_fabrica,
    revisoes: c.revisoes,
    forplan: c.forplan,
    holdback: c.holdback,
    acessorios: c.acessorios,
    adm: c.adm,
    impostos: c.impostos,
    comissoes: c.comissoes,
    desp_gerais: c.desp_gerais,
    custo_total: c.custo_total,
    tabela: c.tabela,
    lucro_bruto: c.lucro_bruto,
    bonus: c.bonus,
    ganhos_indiretos: c.ganhos_indiretos,
  };
}
