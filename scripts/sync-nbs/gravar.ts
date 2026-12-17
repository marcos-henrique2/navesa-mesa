import type { SupabaseClient } from "@supabase/supabase-js";
import type { VendaParsed } from "../../src/lib/parsers/nbs-vendas-xlsx";
import type { VeiculoParsed, SnapshotMeta } from "../../src/lib/parsers/nbs-xlsx";
import { toRow as vendaToRow } from "../../src/lib/data/vendas";
import { gravarSnapshotEstoque, type OpcoesGravacaoSnapshot } from "@/lib/data/snapshot-estoque";
import { chunk } from "../../src/lib/data/supabase";

/**
 * Gravação real (Node, client de service-role) das vendas sincronizadas do
 * Oracle. Reaproveita a MESMA lógica de mapeamento de colunas
 * (`toRow` de src/lib/data/vendas.ts) e o mesmo padrão de upsert por chassi
 * (idempotente — seguro rodar repetido). Não reusa `upsertVendas` direto
 * porque esse tem "use client" e depende de `getSupabase()` (sessão de
 * browser) — aqui o client já vem pronto de fora (SUPABASE_SERVICE_ROLE_KEY,
 * mesmo padrão de `gravarSyncLog` em index.ts).
 *
 * Dedup interno idêntico ao de `upsertVendas`: mantém a ÚLTIMA ocorrência
 * por chassi (Postgres não aceita duplicata no mesmo batch de upsert).
 */
export async function gravarVendasNode(
  sb: SupabaseClient,
  vendas: VendaParsed[],
): Promise<{ total: number; duplicatasIgnoradas: number }> {
  if (vendas.length === 0) return { total: 0, duplicatasIgnoradas: 0 };

  const porChassi = new Map<string, VendaParsed>();
  for (const v of vendas) {
    if (!v.chassi) continue;
    porChassi.set(v.chassi, v);
  }
  const unicas = [...porChassi.values()];
  const duplicatasIgnoradas = vendas.length - unicas.length;

  for (const lote of chunk(unicas.map(vendaToRow), 500)) {
    const { error } = await sb.from("vendas").upsert(lote, { onConflict: "chassi" });
    if (error) throw new Error(`gravarVendasNode: ${error.message}`);
  }
  return { total: unicas.length, duplicatasIgnoradas };
}

/**
 * Sanitiza uma lista de chassis antes de usar num DELETE ... WHERE chassi IN
 * (...): remove null/undefined/vazio, tira espaço, deduplica. Função pura —
 * separada do I/O do Supabase pra ser testável sem depender de rede/DB.
 */
export function sanitizarChassisParaRemocao(chassis: (string | null | undefined)[]): string[] {
  const vistos = new Set<string>();
  for (const c of chassis) {
    const limpo = c?.trim();
    if (limpo) vistos.add(limpo);
  }
  return [...vistos];
}

/** Carro do estoque atual, como `removerVendasFantasma` precisa dele. */
export type CarroEmEstoque = { chassi: string | null | undefined; data_entrada: Date | string | null | undefined };

const DIA_SP = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Dia civil "YYYY-MM-DD" em America/Sao_Paulo (null se ausente/inválido). */
function diaSaoPaulo(d: Date | string | null | undefined): string | null {
  if (d == null || d === "") return null;
  const t = new Date(d);
  return Number.isNaN(t.getTime()) ? null : DIA_SP.format(t);
}

/**
 * Decide (função PURA) quais chassis de `vendas` são fantasma, dado o estoque atual e as
 * vendas gravadas desses chassis.
 *
 * Regra (17/12/2026, consignados): só é fantasma a venda com `data_venda` NO DIA OU DEPOIS da
 * `data_entrada` do carro no estoque atual. Venda ANTERIOR à reentrada é histórico legítimo
 * (o carro foi vendido, saiu e voltou — ex.: consignado que reentra) e fica. Casos:
 *   - venda ≥ entrada → fantasma (a venda foi desfeita no NBS e o carro voltou);
 *   - venda < entrada → histórico, fica (ex.: LJXCU3BB6THF16858, WV1DA42H2PA013464);
 *   - sem `data_entrada` no estoque ou sem `data_venda` na venda → fantasma (comportamento de
 *     antes: sem data não dá pra provar que é histórico, e o estoque manda).
 * Comparação por DIA em Brasília (as duas colunas são timestamptz de DATE do Oracle).
 */
export function escolherVendasFantasma(
  estoque: readonly CarroEmEstoque[],
  vendas: readonly { chassi: string; data_venda: string | null }[],
): string[] {
  const entradaPorChassi = new Map<string, string | null>();
  for (const c of estoque) {
    const chassi = c.chassi?.trim();
    if (chassi) entradaPorChassi.set(chassi, diaSaoPaulo(c.data_entrada));
  }
  const fantasmas = new Set<string>();
  for (const v of vendas) {
    const chassi = v.chassi.trim();
    if (!entradaPorChassi.has(chassi)) continue;
    const entrada = entradaPorChassi.get(chassi) ?? null;
    const venda = diaSaoPaulo(v.data_venda);
    if (entrada == null || venda == null || venda >= entrada) fantasmas.add(chassi);
  }
  return [...fantasmas];
}

/**
 * Remove de `vendas` (Supabase) as vendas "fantasma" dos carros que estão, HOJE, no estoque
 * atual (`estoqueAtual` — a mesma lista validada que `syncVeiculos()` usa pra gravar o
 * snapshot, ver FILTRO_ESTOQUE em sync-veiculos.ts).
 *
 * Por quê: um veículo não pode estar em estoque E vendido DEPOIS de entrar. Se estiver, é uma
 * venda "fantasma" — um upsert antigo que nunca foi desfeito, porque o sync de vendas só faz
 * UPSERT (nunca DELETE) e a query de vendas (janela de 90 dias) para de encontrar aquele
 * chassi quando a venda é desfeita no NBS (devolução, financiamento caiu etc). Achado do
 * Marcos testando a tela de conferência: carros em estoque apareciam como "Vendido" — e
 * também distorcia o relatório "Vendas Usados Matriz", que lê `vendas` inteira.
 *
 * Desde os consignados (065), venda ANTERIOR à reentrada do carro é preservada — ver
 * `escolherVendasFantasma`. Antes, todo chassi em estoque era apagado de `vendas`, o que
 * apagaria 2 vendas legítimas de reentrada.
 *
 * DELETE de verdade (não upsert). `removidos` reflete só as linhas de fato apagadas.
 */
export async function removerVendasFantasma(
  sb: SupabaseClient,
  estoqueAtual: readonly CarroEmEstoque[],
): Promise<{ removidos: number; preservadas: number }> {
  const chassis = sanitizarChassisParaRemocao(estoqueAtual.map((c) => c.chassi));
  if (chassis.length === 0) return { removidos: 0, preservadas: 0 };

  let removidos = 0;
  let preservadas = 0;
  for (const lote of chunk(chassis, 500)) {
    const { data, error: erroLeitura } = await sb.from("vendas").select("chassi, data_venda").in("chassi", lote);
    if (erroLeitura) throw new Error(`removerVendasFantasma: ${erroLeitura.message}`);
    const vendas = (data ?? []) as { chassi: string; data_venda: string | null }[];
    const fantasmas = escolherVendasFantasma(estoqueAtual, vendas);
    preservadas += vendas.length - fantasmas.length;
    if (fantasmas.length === 0) continue;
    const { error, count } = await sb.from("vendas").delete({ count: "exact" }).in("chassi", fantasmas);
    if (error) throw new Error(`removerVendasFantasma: ${error.message}`);
    removidos += count ?? 0;
  }
  return { removidos, preservadas };
}

/**
 * Gravação real (Node, client de service-role) do snapshot de estoque
 * sincronizado do Oracle. Delega pra `gravarSnapshotEstoque`
 * (src/lib/data/snapshot-estoque.ts): lotes de 250, retry com backoff em
 * statement timeout, conferência de contagem e ROLLBACK do snapshot se
 * qualquer passo falhar — nunca deixa um snapshot incompleto como o mais
 * recente (incidente 06/11/2026, snapshot 394 com 0 veículos).
 */
export async function gravarVeiculosNode(
  sb: SupabaseClient,
  veiculos: VeiculoParsed[],
  meta: SnapshotMeta,
  opcoes?: OpcoesGravacaoSnapshot,
): Promise<{ snapshotId: number; inseridos: number }> {
  return gravarSnapshotEstoque(sb, veiculos, meta, "gravarVeiculosNode", opcoes);
}
