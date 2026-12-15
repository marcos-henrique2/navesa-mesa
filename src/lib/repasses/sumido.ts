/**
 * Sumido (GLOSSARY.md): o veículo que estava Publicado no Auto Avaliar e saiu do
 * arquivo sem registro de venda. Regra do Marcos (15/12/2026, ADR 0001): um
 * Sumido nunca é apagado automaticamente nem em lote — só fica sinalizado para
 * conferência (`repasses.sumido_em`, migration 062).
 *
 * Módulo puro: as decisões aqui são testadas sem banco.
 */
import { STATUS_ATIVOS_NO_ANUNCIO } from "@/lib/repasses/presenca-arquivo-auto-avaliar";

/** Foi sinalizado como Sumido em algum momento (independe do status atual). */
export function foiSinalizadoSumido(r: { sumido_em?: string | null }): boolean {
  return r.sumido_em != null;
}

/**
 * Sumido ainda aguardando conferência: sinalizado e ainda em status de anúncio.
 * Depois de virar vendido/não vendido o desfecho já foi decidido e o sinal deixa
 * de pedir ação (a coluna fica como histórico).
 */
export function aguardandoConferencia(r: { sumido_em?: string | null; status: string }): boolean {
  return foiSinalizadoSumido(r) && STATUS_ATIVOS_NO_ANUNCIO.includes(r.status);
}

/**
 * Separa uma seleção para remoção em lote: Sumido não entra em lote, nunca.
 * Quem chama decide o que fazer com `sumidos` (o /repasses recusa o lote inteiro).
 */
export function separarLoteParaRemocao<T extends { sumido_em?: string | null }>(
  itens: ReadonlyArray<T>,
): { removiveis: T[]; sumidos: T[] } {
  const removiveis: T[] = [];
  const sumidos: T[] = [];
  for (const r of itens) (foiSinalizadoSumido(r) ? sumidos : removiveis).push(r);
  return { removiveis, sumidos };
}
