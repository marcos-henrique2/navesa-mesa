/**
 * Snapshot dos carros filtrados → itens de `mesa_criar_rodada` (arquitetura
 * §2.1). `custo_real` sai de `calcularCustoReal`, a MESMA função da coluna do
 * Relatório customizado (precisão no centavo).
 */

import { calcularCustoReal } from "@/lib/export/custo-real";
import type { VeiculoExportavel } from "@/lib/export/colunas-estoque";
import type { ItemRodada, ItemRodadaNovo } from "@/lib/mesa/tipos";

/** Texto do NBS pode vir null em runtime mesmo tipado como string. */
function txt(v: string | null | undefined): string {
  return typeof v === "string" ? v.trim() : "";
}

/**
 * Carro sem placa ou sem chassi não entra na rodada (a planilha casa por
 * placa/chassi e a 057 exige os dois). Sai com aviso no modal, sem derrubar
 * a geração dos outros.
 */
export function separarParaRodada<T extends Pick<VeiculoExportavel, "placa" | "chassi">>(
  veiculos: readonly T[],
): { aptos: T[]; excluidos: T[] } {
  const aptos: T[] = [];
  const excluidos: T[] = [];
  for (const v of veiculos) (txt(v.placa) && txt(v.chassi) ? aptos : excluidos).push(v);
  return { aptos, excluidos };
}

export function itensDaRodada(veiculos: readonly VeiculoExportavel[]): ItemRodadaNovo[] {
  return veiculos.map((v, i) => ({
    ordem: i + 1,
    chassi: txt(v.chassi).toUpperCase(),
    placa: txt(v.placa),
    cod_empresa: v.cod_empresa,
    loja_nome: v.empresa_nome ?? null,
    patio: txt(v.patio) || null,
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
