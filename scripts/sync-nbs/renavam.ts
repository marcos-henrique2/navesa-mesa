/**
 * RENAVAM do estoque → `public.veiculo_renavam` (066, SÓ ADMIN no RLS).
 *
 * Fonte: NBS.VEICULOS.RENAVAM, que já vem no `SELECT v.*` do estoque (sync-veiculos.ts). O dado
 * NÃO entra em `veiculos`/`VeiculoParsed` (o vendedor e o cérebro leem `veiculos`): vai só para a
 * tabela à parte.
 *
 * Regras:
 *   - só carros do estoque atual com RENAVAM não vazio (trim);
 *   - chassi = o MESMO valor gravado em `veiculos` (o `chassi` do VeiculoParsed da mesma linha);
 *   - dedupe por chassi antes do upsert (Postgres recusa a mesma chave 2x no lote): fica a última;
 *   - upsert por chassi com {chassi, renavam, visto_em}: nunca grava nulo por cima, nunca apaga.
 * `renavam_valido` (gerada) e `atualizado_em` (trigger) não são enviados.
 *
 * O passo NÃO é fatal (index.ts): erro (ex.: 066 não aplicada) vira aviso e o snapshot segue.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { chassiDaLinha } from "./mapear-veiculo";

export type LinhaRenavam = { chassi: string; renavam: string; visto_em: string };

export type ParRenavam = { chassi: string | null | undefined; renavam: unknown };

export const LOTE_UPSERT_RENAVAM = 500;

function texto(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
}

/**
 * Pares (chassi, RENAVAM cru) tirados da PRÓPRIA linha: o chassi sai de `chassiDaLinha`, a mesma
 * regra (candidatos + trim) que o mapeador usa para `veiculos.chassi` — sem juntar por índice.
 */
export function paresRenavam(rows: readonly Record<string, unknown>[]): ParRenavam[] {
  return rows.map((row) => ({ chassi: chassiDaLinha(row), renavam: row["RENAVAM"] }));
}

/** Payload do upsert (PURO): trim, linha vazia fora, dedupe por chassi (última vence). */
export function montarPayloadRenavam(pares: readonly ParRenavam[], vistoEm: Date): LinhaRenavam[] {
  const visto_em = vistoEm.toISOString();
  const porChassi = new Map<string, LinhaRenavam>();
  for (const p of pares) {
    const chassi = texto(p.chassi);
    const renavam = texto(p.renavam);
    if (!chassi || !renavam) continue;
    porChassi.set(chassi, { chassi, renavam, visto_em });
  }
  return [...porChassi.values()];
}

/** Upsert em lotes. Lança no primeiro erro (quem chama trata como aviso). */
export async function gravarRenavams(sb: SupabaseClient, linhas: readonly LinhaRenavam[]): Promise<number> {
  let gravados = 0;
  for (let i = 0; i < linhas.length; i += LOTE_UPSERT_RENAVAM) {
    const lote = linhas.slice(i, i + LOTE_UPSERT_RENAVAM);
    const { error } = await sb.from("veiculo_renavam").upsert(lote, { onConflict: "chassi" });
    if (error) throw new Error(`upsert veiculo_renavam: ${error.message}`);
    gravados += lote.length;
  }
  return gravados;
}
