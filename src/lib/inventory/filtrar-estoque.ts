/**
 * `filtrarEstoque` (PURO): a lista de carros que a tela de Estoque mostra para um conjunto de
 * filtros. É a MESMA função usada pelo Estoque (`useVeiculosTable`) e pelos relatórios salvos
 * (`src/lib/relatorios/membros.ts`), para os dois nunca divergirem (doc relatorios-salvos R5).
 *
 * Preserva a ordem de entrada. `preFiltro` é o recorte de contexto da tela que não é filtro
 * salvável (hoje só o "modo prioridade" vindo do painel); roda antes dos filtros, como antes.
 */
import type { VeiculoParsed } from "@/lib/parsers/tipos-nbs";
import { passaFiltrosEstoque, type ApoioFiltrosEstoque, type FiltrosEstoque } from "@/lib/inventory/filtros-estoque";

export function filtrarEstoque<V extends VeiculoParsed>(
  veiculos: readonly V[],
  filtros: FiltrosEstoque,
  apoio: ApoioFiltrosEstoque,
  preFiltro?: (v: V) => boolean,
): V[] {
  return veiculos.filter((v) => {
    if (preFiltro && !preFiltro(v)) return false;
    return passaFiltrosEstoque(v, filtros, apoio);
  });
}
