import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Retenção dos snapshots de estoque (migration 055, `podar_snapshots_veiculos`).
 *
 * Chamada ao FINAL de cada rodada do sync que gravou snapshot novo. Regra (no banco):
 * snapshot atual + todos dos últimos 14 dias + último de cada dia até 90 dias + último
 * de cada semana antes disso; a linha de origem de cada chassi (`veiculos_origem`)
 * nunca é apagada.
 *
 * Lote pequeno (5.000 linhas) pra caber no statement_timeout de 8 s do PostgREST: em
 * regime, cada rodada só tem ~1.100 linhas a podar (o snapshot que saiu da janela de
 * 14 dias). O backlog inicial (~520 mil linhas) é podado manualmente no SQL Editor —
 * ver roteiro no fim da 055; se não for, o sync vai comendo 5.000 por rodada.
 *
 * NUNCA lança: retorna `{ ok: false, erro }` e o sync segue. Poda é manutenção — perder
 * uma rodada de poda não custa nada; derrubar o sync custaria o estoque do dia.
 */
export const PODA_LOTE_PADRAO = 5000;

export const FLAG_SEM_PODA = "--sem-poda-snapshots";

/**
 * A poda só roda quando: há credencial service_role, ESTA rodada gravou snapshot
 * novo (se o sync parar de gravar, nada é podado) e não veio `--sem-poda-snapshots`.
 */
export function deveRodarPoda(p: {
  supabaseDisponivel: boolean;
  snapshotIdAtual: number | null | undefined;
  argv: readonly string[];
}): boolean {
  return p.supabaseDisponivel && p.snapshotIdAtual != null && !p.argv.includes(FLAG_SEM_PODA);
}

export type ResultadoPoda =
  | {
      ok: true;
      linhasApagadas: number;
      snapshotsTocados: number;
      cabecalhosApagados: number;
      podeHaverMais: boolean;
    }
  | { ok: false; erro: string };

type LinhaRpc = {
  linhas_apagadas: number | string | null;
  snapshots_tocados: number | null;
  cabecalhos_apagados: number | null;
  pode_haver_mais: boolean | null;
};

export async function podarSnapshotsVeiculos(
  sb: Pick<SupabaseClient, "rpc">,
  maxLinhas: number = PODA_LOTE_PADRAO,
): Promise<ResultadoPoda> {
  try {
    const { data, error } = await sb.rpc("podar_snapshots_veiculos", { p_max_linhas: maxLinhas });
    if (error) return { ok: false, erro: error.message };
    const linha = (Array.isArray(data) ? data[0] : data) as LinhaRpc | null | undefined;
    if (!linha) return { ok: false, erro: "podar_snapshots_veiculos não retornou linha" };
    return {
      ok: true,
      // bigint chega como string em alguns caminhos do PostgREST
      linhasApagadas: Number(linha.linhas_apagadas ?? 0),
      snapshotsTocados: Number(linha.snapshots_tocados ?? 0),
      cabecalhosApagados: Number(linha.cabecalhos_apagados ?? 0),
      podeHaverMais: Boolean(linha.pode_haver_mais),
    };
  } catch (err) {
    return { ok: false, erro: err instanceof Error ? err.message : String(err) };
  }
}
