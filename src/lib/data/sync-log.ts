import { getSupabase } from "@/lib/data/supabase";
import type { RegistroSync } from "@/lib/sync/status-sync";

const COLUNAS = "fonte, status, iniciado_em, finalizado_em";

/**
 * Lê do `sync_log`, por fonte, a última execução e o último sucesso — 2 consultas
 * `limit 1` por fonte, todas servidas pelo índice (fonte, iniciado_em DESC).
 * O resultado alimenta as funções puras de `@/lib/sync/status-sync`.
 * Erro na consulta → lança (quem chama decide não mostrar nada).
 */
export async function lerRegistrosSync(fontes: readonly string[]): Promise<RegistroSync[]> {
  const sb = getSupabase();
  const consultas = fontes.flatMap((fonte) => [
    sb.from("sync_log").select(COLUNAS).eq("fonte", fonte).order("iniciado_em", { ascending: false }).limit(1),
    sb
      .from("sync_log")
      .select(COLUNAS)
      .eq("fonte", fonte)
      .eq("status", "sucesso")
      .order("iniciado_em", { ascending: false })
      .limit(1),
  ]);
  const respostas = await Promise.all(consultas);
  const erro = respostas.find((r) => r.error)?.error;
  if (erro) throw new Error(erro.message);
  return respostas.flatMap((r) => (r.data as RegistroSync[] | null) ?? []);
}
