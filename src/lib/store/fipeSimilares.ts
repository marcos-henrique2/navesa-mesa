/**
 * "Aplicar pra todos os parecidos" do FipeReviewDrawer (PURO).
 *
 * O override manual (SCORE_MANUAL) nunca é revalidado pelo sync. Por isso, ao propagar a escolha
 * para carros parecidos, só entram os que ainda NÃO têm FIPE confirmada: uma FIPE automática
 * confirmada ou o manual de outro carro nunca são sobrescritos por tabela.
 */
import { isFipeConfirmado, type BatchResult } from "@/lib/fipe/batch-tipos";
import type { VeiculoParsed } from "@/lib/parsers/tipos-nbs";
import { normalizarIdentificador } from "@/lib/utils/placa";

/** Mesma marca, modelo NBS, ano-modelo e combustível. */
export function saoSimilares(a: VeiculoParsed, b: VeiculoParsed): boolean {
  return (
    (a.marca ?? "").trim().toUpperCase() === (b.marca ?? "").trim().toUpperCase() &&
    a.modelo.trim().toUpperCase() === b.modelo.trim().toUpperCase() &&
    (a.ano_modelo ?? 0) === (b.ano_modelo ?? 0) &&
    (a.combustivel ?? "").trim().toUpperCase() === (b.combustivel ?? "").trim().toUpperCase()
  );
}

export type SimilaresFipe = {
  /** Parecidos sem FIPE confirmada: recebem a escolha se "aplicar pra todos" estiver marcado. */
  semFipe: VeiculoParsed[];
  /** Parecidos com FIPE confirmada (automática ou manual): ficam como estão. */
  comFipe: number;
};

export function similaresParaAplicar(
  alvo: VeiculoParsed,
  estoque: readonly VeiculoParsed[],
  batch: BatchResult | null | undefined,
): SimilaresFipe {
  // Sem o batch não dá para saber quem já tem FIPE confirmada: não propaga para ninguém.
  if (!batch) return { semFipe: [], comFipe: 0 };
  const confirmados = new Set<string>();
  for (const item of Object.values(batch?.items ?? {})) {
    if (isFipeConfirmado(item)) confirmados.add(normalizarIdentificador(item.chassi));
  }
  const chAlvo = normalizarIdentificador(alvo.chassi);
  const semFipe: VeiculoParsed[] = [];
  let comFipe = 0;
  for (const v of estoque) {
    const ch = normalizarIdentificador(v.chassi);
    if (ch === chAlvo || !saoSimilares(v, alvo)) continue;
    if (confirmados.has(ch)) comFipe++;
    else semFipe.push(v);
  }
  return { semFipe, comFipe };
}
