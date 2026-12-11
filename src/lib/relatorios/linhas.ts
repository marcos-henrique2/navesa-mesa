/**
 * Linhas de um relatório salvo (PURO): o carro do estoque enriquecido com o que as colunas do
 * catálogo precisam (nome da loja, FIPE, FIPE confirmada, avaliação AA vigente).
 */
import { isFipeConfirmado, type BatchResult } from "@/lib/fipe/batch-tipos";
import { normalizarIdentificador, normalizarPlaca } from "@/lib/utils/placa";
import type { VeiculoParsed } from "@/lib/parsers/tipos-nbs";
import type { VeiculoExportavel } from "@/lib/export/colunas-estoque";
import type { AvaliacaoAA } from "@/lib/aa/custo-aa";

/** chassi normalizado → preço FIPE, só itens `isFipeConfirmado`. */
export function mapaFipeConfirmada(batch: BatchResult | null | undefined): Map<string, number> {
  const m = new Map<string, number>();
  for (const item of Object.values(batch?.items ?? {})) {
    if (isFipeConfirmado(item)) m.set(normalizarIdentificador(item.chassi), item.precoFipe);
  }
  return m;
}

/** chassi normalizado → preço FIPE com o critério antigo da coluna `fipe` (plausibilidade). */
export function mapaFipeAntiga(batch: BatchResult | null | undefined): Map<string, number> {
  const m = new Map<string, number>();
  for (const item of Object.values(batch?.items ?? {})) {
    if (item.plausibilidadeVerificada === true) m.set(normalizarIdentificador(item.chassi), item.precoFipe);
  }
  return m;
}

export type ApoioLinhas = {
  nomeLoja: (cod: number) => string | null;
  fipe: ReadonlyMap<string, number>;
  fipeConfirmada: ReadonlyMap<string, number>;
  /** placa normalizada → avaliação vigente (view aa_avaliacao_vigente). */
  aaPorPlaca: ReadonlyMap<string, AvaliacaoAA>;
};

export function montarLinha(v: VeiculoParsed, a: ApoioLinhas): VeiculoExportavel {
  const ch = normalizarIdentificador(v.chassi);
  return {
    ...v,
    empresa_nome: a.nomeLoja(v.cod_empresa),
    fipe: a.fipe.get(ch) ?? null,
    fipe_confirmada: a.fipeConfirmada.get(ch) ?? null,
    aa: a.aaPorPlaca.get(normalizarPlaca(v.placa)) ?? null,
  };
}
