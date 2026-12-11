/**
 * Ganchos do sync NBS para os relatórios salvos (migration 060):
 *   - `estoque_registrar_diff(origem)`: diff global do estoque (feed "o que mudou" e o selo
 *     "NBS de HH:MM"). Idempotente; 1ª execução só semeia.
 *   - `relatorio_purgar_lixeira()`: apaga de vez relatórios na lixeira há > 30 dias, 1x por dia.
 * NUNCA derrubam o sync: se a 060 ainda não foi aplicada (função não existe) ou der erro,
 * só registram um aviso no log.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";

export const CAMINHO_PURGA_LIXEIRA = resolve(process.cwd(), "scripts/sync-nbs/relatorio-purga.local.json");

type ErroRpc = { message: string; code?: string } | null;

function funcaoAusente(e: ErroRpc): boolean {
  return !!e && (e.code === "PGRST202" || e.code === "42883" || /does not exist|could not find the function/i.test(e.message));
}

export type ResultadoGancho = { ok: boolean; mensagem: string };

export async function registrarDiffEstoque(sb: SupabaseClient, origem: "nbs" | "fipe"): Promise<ResultadoGancho> {
  try {
    const { data, error } = await sb.rpc("estoque_registrar_diff", { p_origem: origem });
    if (error) {
      return {
        ok: false,
        mensagem: funcaoAusente(error)
          ? `diff do estoque (${origem}) pulado: migration 060 ainda não aplicada`
          : `diff do estoque (${origem}) falhou (sync segue normal): ${error.message}`,
      };
    }
    const r = (data ?? {}) as Record<string, number | boolean | string | null | undefined>;
    const n = (k: string) => (typeof r[k] === "number" ? (r[k] as number) : 0);
    const partes = [
      `diff do estoque (${origem}): ${n("entraram")} entraram, ${n("sairam")} saíram, ` +
        `${n("mudaram_patio") + n("mudaram_loja")} mudaram de pátio/loja, ${n("campos")} campo(s)`,
    ];
    if (r.semeadura) partes.push("1ª execução (semeadura)");
    if (r.alerta) partes.push(`ALERTA: ${r.alerta}`);
    return { ok: true, mensagem: partes.join(" · ") };
  } catch (err) {
    return { ok: false, mensagem: `diff do estoque (${origem}) falhou (sync segue normal): ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** Dia civil em Brasília ("YYYY-MM-DD"). */
export function diaBrasilia(agora: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(agora);
}

/** Purga 1x por dia: só se a última purga com sucesso não foi hoje. */
export function devePurgar(ultimoDia: string | null, hoje: string): boolean {
  return ultimoDia !== hoje;
}

function lerUltimoDia(caminho: string): string | null {
  try {
    if (!existsSync(caminho)) return null;
    const o = JSON.parse(readFileSync(caminho, "utf8")) as { dia?: unknown };
    return typeof o.dia === "string" ? o.dia : null;
  } catch {
    return null;
  }
}

export async function purgarLixeiraUmaVezPorDia(
  sb: SupabaseClient,
  caminho: string = CAMINHO_PURGA_LIXEIRA,
  agora: Date = new Date(),
): Promise<ResultadoGancho | null> {
  const hoje = diaBrasilia(agora);
  if (!devePurgar(lerUltimoDia(caminho), hoje)) return null;
  try {
    const { data, error } = await sb.rpc("relatorio_purgar_lixeira");
    if (error) {
      return {
        ok: false,
        mensagem: funcaoAusente(error)
          ? "purga da lixeira de relatórios pulada: migration 060 ainda não aplicada"
          : `purga da lixeira de relatórios falhou (sync segue normal): ${error.message}`,
      };
    }
    try {
      writeFileSync(caminho, JSON.stringify({ dia: hoje }), "utf8");
    } catch {
      // Sem o marcador, purga de novo na próxima rodada: idempotente, só custa uma chamada.
    }
    return { ok: true, mensagem: `lixeira de relatórios: ${Number(data ?? 0)} relatório(s) apagado(s) de vez` };
  } catch (err) {
    return { ok: false, mensagem: `purga da lixeira de relatórios falhou (sync segue normal): ${err instanceof Error ? err.message : String(err)}` };
  }
}
