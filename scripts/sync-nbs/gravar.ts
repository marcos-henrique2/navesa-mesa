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

/** Chave "CHASSI|YYYY-MM-DD" de uma venda confirmada no NBS (dia em Brasília). */
export function chaveVendaNbs(chassi: string, dataVenda: Date | string | null | undefined): string | null {
  const dia = diaSaoPaulo(dataVenda);
  const c = chassi.trim();
  return dia && c ? `${c}|${dia}` : null;
}

/**
 * Decide (função PURA) quais chassis de `vendas` são fantasma, dado o estoque atual, as vendas
 * gravadas desses chassis e as vendas que o NBS CONFIRMA hoje (`confirmadasNbs`, chaves de
 * `chaveVendaNbs`).
 *
 * Como o NBS guarda (conferido no Oracle em 17/12/2026, só SELECT):
 *   - REENTRADA = linha NOVA em NBS.VEICULOS (STATUS 'E', DATA_ENTRADA nova); a linha antiga
 *     fica com STATUS 'V' e DATA_VENDA preenchida. 47 carros do estoque atual têm outra linha
 *     vendida (ex.: LJXCU3BB6THF16858 vendido 08/10 e reentrou 04/11; WV1DA42H2PA013464
 *     vendido 20/07 e reentrou 16/12).
 *   - VENDA DESFEITA = a MESMA linha: DATA_VENDA volta a vazio e DATA_VENDA_ORIGINAL /
 *     DATA_DEV_VENDA são preenchidas; DATA_ENTRADA NÃO muda (17 carros no estoque, 0 com
 *     entrada posterior à venda original).
 *
 * Regra: a venda só é PRESERVADA quando é anterior (por dia) à entrada atual E o NBS ainda tem
 * uma linha do mesmo chassi vendida naquele dia. Venda desfeita some da DATA_VENDA no NBS, então
 * nunca é reconfirmada e é apagada, mesmo que a DATA_ENTRADA um dia mude. Sem data (entrada ou
 * venda) também apaga, como antes.
 */
export function escolherVendasFantasma(
  estoque: readonly CarroEmEstoque[],
  vendas: readonly { chassi: string; data_venda: string | null }[],
  confirmadasNbs: ReadonlySet<string>,
): string[] {
  const fantasmas = new Set<string>();
  const anteriores = new Set(vendasAnterioresAEntrada(estoque, vendas));
  const noEstoque = entradasPorChassi(estoque);
  for (const v of vendas) {
    const chassi = v.chassi.trim();
    if (!noEstoque.has(chassi)) continue;
    const chave = chaveVendaNbs(chassi, v.data_venda);
    const preserva = anteriores.has(chassi) && chave != null && confirmadasNbs.has(chave);
    if (!preserva) fantasmas.add(chassi);
  }
  return [...fantasmas];
}

function entradasPorChassi(estoque: readonly CarroEmEstoque[]): Map<string, string | null> {
  const m = new Map<string, string | null>();
  for (const c of estoque) {
    const chassi = c.chassi?.trim();
    if (chassi) m.set(chassi, diaSaoPaulo(c.data_entrada));
  }
  return m;
}

/**
 * Chassis cuja venda gravada é de DIA anterior à entrada atual (candidatas a passagem antiga).
 * Só esses vão pro NBS reconfirmar (dezenas, não o estoque inteiro).
 */
export function vendasAnterioresAEntrada(
  estoque: readonly CarroEmEstoque[],
  vendas: readonly { chassi: string; data_venda: string | null }[],
): string[] {
  const entradas = entradasPorChassi(estoque);
  const out = new Set<string>();
  for (const v of vendas) {
    const chassi = v.chassi.trim();
    const entrada = entradas.get(chassi) ?? null;
    const venda = diaSaoPaulo(v.data_venda);
    if (entrada != null && venda != null && venda < entrada) out.add(chassi);
  }
  return [...out];
}

/** Consulta ao NBS: chaves `chaveVendaNbs` das vendas existentes (DATA_VENDA real) desses chassis. */
export type ConfirmarVendasNbs = (chassis: string[]) => Promise<Set<string>>;

/**
 * Remove de `vendas` (Supabase) as vendas "fantasma" dos carros que estão, HOJE, no estoque
 * atual (`estoqueAtual` — a mesma lista validada que `syncVeiculos()` usa pra gravar o
 * snapshot, ver FILTRO_ESTOQUE em sync-veiculos.ts).
 *
 * Por quê: um veículo não pode estar em estoque E com a venda que o tirou do estoque. Se
 * estiver, é uma venda "fantasma" — um upsert antigo que nunca foi desfeito, porque o sync de
 * vendas só faz UPSERT (nunca DELETE) e a query de vendas (janela de 90 dias) para de encontrar
 * aquele chassi quando a venda é desfeita no NBS. Achado do Marcos testando a tela de
 * conferência: carros em estoque apareciam como "Vendido" — e também distorcia o relatório
 * "Vendas Usados Matriz", que lê `vendas` inteira.
 *
 * Desde os consignados (065), a venda de uma passagem ANTERIOR do carro é preservada quando o
 * NBS a reconfirma (ver `escolherVendasFantasma`). Antes, todo chassi em estoque era apagado de
 * `vendas`, o que apagaria vendas legítimas de reentrada.
 *
 * DELETE de verdade (não upsert). `removidos` reflete só as linhas de fato apagadas.
 */
export async function removerVendasFantasma(
  sb: SupabaseClient,
  estoqueAtual: readonly CarroEmEstoque[],
  confirmarNoNbs: ConfirmarVendasNbs,
): Promise<{ removidos: number; preservadas: number; falhaNbs: string | null }> {
  const chassis = sanitizarChassisParaRemocao(estoqueAtual.map((c) => c.chassi));
  if (chassis.length === 0) return { removidos: 0, preservadas: 0, falhaNbs: null };

  // 1. Lê tudo antes de apagar qualquer coisa: se a reconfirmação no NBS falhar, nada é apagado.
  const vendas: { chassi: string; data_venda: string | null }[] = [];
  for (const lote of chunk(chassis, 500)) {
    const { data, error: erroLeitura } = await sb.from("vendas").select("chassi, data_venda").in("chassi", lote);
    if (erroLeitura) throw new Error(`removerVendasFantasma: ${erroLeitura.message}`);
    vendas.push(...((data ?? []) as { chassi: string; data_venda: string | null }[]));
  }

  // 2. Reconfirma no NBS só os candidatos a passagem anterior. Falha aqui PULA a limpeza (não
  //    derruba o sync de vendas, cujo upsert já foi feito): sem a resposta do NBS não dá pra
  //    separar reentrada legítima de venda desfeita.
  const reconfirmar = vendasAnterioresAEntrada(estoqueAtual, vendas);
  let confirmadas = new Set<string>();
  if (reconfirmar.length > 0) {
    try {
      confirmadas = await confirmarNoNbs(reconfirmar);
    } catch (err) {
      return { removidos: 0, preservadas: 0, falhaNbs: err instanceof Error ? err.message : String(err) };
    }
  }

  // 3. Apaga as fantasmas.
  const fantasmas = escolherVendasFantasma(estoqueAtual, vendas, confirmadas);
  const preservadas = vendas.length - fantasmas.length;
  let removidos = 0;
  for (const lote of chunk(fantasmas, 500)) {
    const { error, count } = await sb.from("vendas").delete({ count: "exact" }).in("chassi", lote);
    if (error) throw new Error(`removerVendasFantasma: ${error.message}`);
    removidos += count ?? 0;
  }
  return { removidos, preservadas, falhaNbs: null };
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
