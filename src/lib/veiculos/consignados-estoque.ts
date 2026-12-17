/**
 * Faixa "Consignados" da tela de Estoque (065, variação B do mockup aprovado). PURO.
 *
 * Conta os consignados do estoque atual respeitando SÓ o filtro de loja (a faixa existe pra
 * mostrar quantos há e oferecer "Ver só consignados", então não some com os outros filtros).
 * Valor em R$ = mesmo custo dos 3 cards (`valor_aquisicao`, campo do NBS, sem tratamento
 * especial — decisão do Marcos, 17/12/2026). Real × preparação pela mesma regra dos cards.
 */
import type { VeiculoParsed } from "@/lib/parsers/tipos-nbs";
import { classificarPatio } from "@/lib/inventory/status";

export type ResumoConsignados = { qt: number; rs: number; realQt: number; prepQt: number };

export function resumirConsignados(veiculos: readonly VeiculoParsed[], loja: number | null): ResumoConsignados {
  const r: ResumoConsignados = { qt: 0, rs: 0, realQt: 0, prepQt: 0 };
  for (const v of veiculos) {
    if (!v.consignado) continue;
    if (loja != null && v.cod_empresa !== loja) continue;
    r.qt++;
    r.rs += v.valor_aquisicao ?? 0;
    if (classificarPatio(v.patio) === "preparacao") r.prepQt++;
    else r.realQt++;
  }
  return r;
}
