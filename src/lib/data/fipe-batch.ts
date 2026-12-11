"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { SCORE_MANUAL, SCORE_REVOGADO, ehFipeManual, type BatchResult } from "@/lib/fipe/batch-tipos";
import { chunk, getSupabase, selectAll } from "@/lib/data/supabase";
import { fipeBatchToRow, montarBatchFipe, type FipeBatchRow } from "@/lib/data/mappers/fipe-batch";
import type { BatchFipeItem } from "@/lib/fipe/batch-tipos";

/** Erro de permissão do banco (RLS / grant): o perfil não pode alterar a FIPE. */
export class FipeSemPermissaoError extends Error {
  constructor(detalhe: string) {
    super(`Seu perfil não pode alterar a FIPE. (${detalhe})`);
    this.name = "FipeSemPermissaoError";
  }
}

/** `true` para erro de permissão do Postgres/PostgREST (42501, RLS, permission denied). */
export function ehErroPermissao(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === "42501") return true;
  return /permission denied|row-level security/i.test(error.message ?? "");
}

/**
 * Lê todo o batch do Supabase e monta o BatchResult (mapper puro em
 * `@/lib/data/mappers/fipe-batch`, que também reconstrói os erros de confiança).
 */
export async function loadBatchFromSupabase(): Promise<BatchResult | null> {
  const sb = getSupabase();
  const rows = await selectAll<FipeBatchRow>(sb, "fipe_batch", { orderBy: "chassi" });
  return montarBatchFipe(rows);
}

/**
 * Grava o batch no Supabase.
 *
 * `sb` é opcional e existe só pra permitir rodar isso fora do browser (script
 * Node do sync, sem sessão de usuário): quando fornecido, usa esse client em
 * vez de `getSupabase()` (que depende de sessão de browser). Mesmo padrão de
 * `gravarVendasNode`/`gravarVeiculosNode` em scripts/sync-nbs/gravar.ts —
 * aqui injetado em vez de duplicado, porque a lógica de matching em
 * `runFipeBatch` não pode ter duas cópias para manter sincronizadas.
 */
export async function saveBatchToSupabase(result: BatchResult, sb?: SupabaseClient): Promise<void> {
  const itens = Object.values(result.items);

  // Invariante de escrita: preço sem tabela de referência não entra no banco.
  //
  // `runFipeBatch` já aborta antes de buscar qualquer preço quando não consegue
  // resolver a referência, e o drawer sempre carimba a que usou — então chegar
  // aqui sem referência é bug de programação, não caso de borda operacional.
  // Falhar alto é o certo: gravar em silêncio recria exatamente a situação que
  // a migration 022 existe pra encerrar (preço não auditável, impossível de
  // conferir contra o Auto Avaliar).
  //
  // Única exceção: override manual (valor digitado na grade) — quem atesta é a pessoa, e o
  // número não veio de tabela nenhuma. Carimbar uma referência nele seria mentir a origem.
  const semRef = itens.filter((it) => !it.fipeReferencia && !ehFipeManual(it));
  if (semRef.length > 0) {
    throw new Error(
      `saveBatchToSupabase: ${semRef.length} item(ns) sem referência FIPE (ex.: chassi ${semRef[0].chassi}). ` +
        `Nada foi gravado — preço sem tabela de origem não é auditável.`,
    );
  }

  const rows = itens.map((it) => fipeBatchToRow(it, result.timestamp));
  if (rows.length === 0) return;

  // `getSupabase()` só depois da validação: valida a entrada antes de adquirir
  // o recurso. Também é o que torna a invariante testável sem credenciais.
  // Com `sb` injetado (caller já tem um client pronto, ex. service-role no
  // Node), não adquirimos o client de browser — comportamento padrão (sem
  // `sb`) permanece idêntico ao de antes.
  const client = sb ?? getSupabase();
  for (const grupo of chunk(rows)) {
    const { error } = await client.from("fipe_batch").upsert(grupo, { onConflict: "chassi" });
    if (error && ehErroPermissao(error)) throw new FipeSemPermissaoError(error.message);
    if (error) throw new Error(`saveBatchToSupabase: ${error.message}`);
  }
}

/**
 * Rebaixa linhas que estavam confirmadas e deixaram de ser sustentadas pelo
 * matcher (ver `decidirRebaixamentosFipe`): `score = SCORE_REVOGADO` e
 * `plausibilidade_verificada = false`, o que as tira de todo relatório
 * (`isFipeConfirmado` e o relatório de vendas, que olha só a plausibilidade).
 *
 * Rebaixar em vez de apagar: a linha guarda qual modelo/preço estava sendo
 * usado (auditoria e ponto de partida no drawer), e o `atualizado_em` de hoje
 * faz a retentativa diária valer — sem linha, o carro seria reconsultado a
 * cada 2h, gastando cota.
 */
export async function rebaixarLinhasFipe(
  sb: SupabaseClient,
  chassis: string[],
  /**
   * Carimbo de `atualizado_em`. `null` = não mexe (rebaixado sem ter sido
   * consultado, por 429): a linha não conta como "tentada hoje" e volta na
   * próxima rodada.
   */
  agora: Date | null,
): Promise<void> {
  const patch: Record<string, unknown> = { score: SCORE_REVOGADO, plausibilidade_verificada: false };
  if (agora) patch.atualizado_em = agora.toISOString();
  // Lotes pequenos: o filtro `in` vai na URL do PATCH.
  for (const grupo of chunk(chassis, 100)) {
    const { error } = await sb.from("fipe_batch").update(patch).in("chassi", grupo);
    if (error) throw new Error(`rebaixarLinhasFipe: ${error.message}`);
  }
}

/**
 * Grava o preço reconsultado de um override do drawer SÓ se a linha ainda está exatamente como
 * o sync a leu: manual, na referência e no modelo lidos. UPDATE (nunca upsert): se alguém
 * apagou (↺) a linha no meio da rodada, ela não ressuscita; se alguém digitou outro valor ou
 * escolheu outra versão, o filtro não casa e nada muda. Devolve quantas linhas mudaram (0 ou 1).
 */
export async function atualizarManualReconsultado(
  sb: SupabaseClient,
  item: BatchFipeItem,
  lido: { refCod: number; modeloCod: number },
): Promise<number> {
  const patch: Partial<FipeBatchRow> = fipeBatchToRow(item, Date.parse(item.atualizadoEm ?? "") || Date.now());
  delete patch.chassi; // a chave vai no filtro, não no SET
  const { data, error } = await sb
    .from("fipe_batch")
    .update(patch)
    .eq("chassi", item.chassi)
    .gte("score", SCORE_MANUAL)
    .eq("fipe_referencia_cod", lido.refCod)
    .eq("fipe_modelo_cod", lido.modeloCod)
    .select("chassi");
  if (error) throw new Error(`atualizarManualReconsultado: ${error.message}`);
  return data?.length ?? 0;
}

/** Limpa o batch automático. Overrides manuais (`score >= SCORE_MANUAL`) ficam: foram decisão de alguém. */
export async function clearBatchSupabase(): Promise<void> {
  const sb = getSupabase();
  const { error } = await sb
    .from("fipe_batch")
    .delete()
    .or(`score.is.null,score.lt.${SCORE_MANUAL}`);
  if (error) throw new Error(`clearBatchSupabase: ${error.message}`);
}

/**
 * Apaga o override MANUAL de um carro ("voltar para o automático"). Sem linha, o sync trata o
 * carro como nunca tentado e roda o matcher de novo na próxima rodada.
 *
 * O filtro `score >= SCORE_MANUAL` garante que nunca apaga uma FIPE automática (corrida com o
 * sync, cache velho na aba). Devolve quantas linhas saíram: 0 = nada apagado (a linha já não
 * era manual, ou a RLS filtrou o DELETE sem erro — o caller tem de avisar, não fingir sucesso).
 */
export async function apagarFipeManualSupabase(chassi: string, sb?: SupabaseClient): Promise<number> {
  const client = sb ?? getSupabase();
  const { data, error } = await client
    .from("fipe_batch")
    .delete()
    .eq("chassi", chassi)
    .gte("score", SCORE_MANUAL)
    .select("chassi");
  if (error && ehErroPermissao(error)) throw new FipeSemPermissaoError(error.message);
  if (error) throw new Error(`apagarFipeManualSupabase: ${error.message}`);
  return data?.length ?? 0;
}

export async function batchIdadeHorasSupabase(): Promise<number | null> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from("fipe_batch")
    .select("atualizado_em")
    .order("atualizado_em", { ascending: false })
    .limit(1);
  if (error) throw new Error(`batchIdadeHorasSupabase: ${error.message}`);
  if (!data || data.length === 0) return null;
  const ts = new Date(data[0].atualizado_em).getTime();
  return (Date.now() - ts) / (1000 * 60 * 60);
}

export async function contarBatchFipe(): Promise<number> {
  const sb = getSupabase();
  const { count, error } = await sb.from("fipe_batch").select("*", { count: "exact", head: true });
  if (error) throw new Error(`contarBatchFipe: ${error.message}`);
  return count ?? 0;
}
