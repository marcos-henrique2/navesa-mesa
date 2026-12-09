/**
 * Snapshot dos carros filtrados → itens de `mesa_criar_rodada` (arquitetura
 * §2.1). `custo_real` sai de `calcularCustoReal`, a MESMA função da coluna do
 * Relatório customizado (precisão no centavo).
 */

import { calcularCustoReal } from "@/lib/export/custo-real";
import type { VeiculoExportavel } from "@/lib/export/colunas-estoque";
import type { ItemRodada, ItemRodadaNovo } from "@/lib/mesa/tipos";

export function itensDaRodada(veiculos: readonly VeiculoExportavel[]): ItemRodadaNovo[] {
  return veiculos.map((v, i) => ({
    ordem: i + 1,
    chassi: v.chassi.trim().toUpperCase(),
    placa: v.placa.trim(),
    cod_empresa: v.cod_empresa,
    loja_nome: v.empresa_nome ?? null,
    patio: v.patio.trim() || null,
    marca: v.marca,
    modelo: v.modelo,
    ano_fabricacao: v.ano_fabricacao,
    ano_modelo: v.ano_modelo,
    km: v.km,
    cor: v.cor_externa,
    dias_patio: v.dias_patio,
    custo_entrada: v.valor_aquisicao,
    valoriza: v.valoriza,
    custo_real: calcularCustoReal(v.valor_aquisicao, v.valoriza),
    fipe: v.fipe ?? null,
    preco_venda: v.preco_venda,
    veiculo_id_origem: null,
  }));
}

/** Junta os `id` devolvidos pela RPC (casados por `ordem`) aos itens. */
export function itensComId(
  novos: readonly ItemRodadaNovo[],
  devolvidos: readonly { id: number; ordem: number }[],
): ItemRodada[] {
  const porOrdem = new Map(devolvidos.map((d) => [d.ordem, d.id]));
  return novos.map((n) => {
    const id = porOrdem.get(n.ordem);
    if (id == null) throw new Error(`A rodada não devolveu o item da ordem ${n.ordem}`);
    return { ...n, id };
  });
}
