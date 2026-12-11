/**
 * FIPE digitada na grade do relatório (override manual sem versão/referência da tabela FIPE).
 *
 * Cobre: parse pt-BR da célula, decisão da edição (gravar/voltar/recusar), confirmação em todo
 * lugar (mapas da grade, mapper do banco), prioridade do manual sobre o automático, apagar volta
 * ao automático e o sync/batch que nunca sobrescrevem nem rebaixam o manual.
 */
import test from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  SCORE_MANUAL,
  ehFipeDigitada,
  ehFipeManual,
  isFipeConfirmado,
  itemFipeDigitada,
  type BatchFipeItem,
  type BatchResult,
} from "@/lib/fipe/batch-tipos";
import {
  decidirRebaixamentosFipe,
  filtrarVeiculosPendentesFipe,
  revalidarConfirmadosFipe,
  runFipeBatch,
  upsertBatchItem,
  type FipeBatchStatusRow,
} from "@/lib/fipe/batch";
import { apagarFipeManualSupabase, saveBatchToSupabase } from "@/lib/data/fipe-batch";
import { fipeBatchToRow, montarBatchFipe, type FipeBatchRow } from "@/lib/data/mappers/fipe-batch";
import { precoFipeConfiavel } from "@/lib/fipe/confianca";
import { lerEntrada } from "@/lib/relatorios/celula";
import { decidirEdicaoFipe, estadoFipe, mapaEstadoFipe, mapaFipeAntiga, mapaFipeConfirmada } from "@/lib/relatorios/linhas";
import { veiculo } from "./_mocks";

const AGORA = new Date("2026-12-11T13:00:00Z");
const REF = 340;

function batch(items: BatchFipeItem[]): BatchResult {
  return {
    timestamp: 0,
    items: Object.fromEntries(items.map((i) => [i.chassi, i])),
    erros: [],
    totalGrupos: 0,
    totalVeiculos: items.length,
    persistenciaErro: null,
  };
}

function auto(chassi: string, preco: number, over: Partial<BatchFipeItem> = {}): BatchFipeItem {
  return {
    chassi,
    precoFipe: preco,
    match: { marcaCod: "6", marcaNome: "Audi", modeloCod: 1, modeloNome: "Q7", anoCod: "2022-1", anoNome: "2022 Gasolina" },
    score: 0.9,
    plausibilidadeVerificada: true,
    fipeReferencia: "dezembro/2026",
    fipeReferenciaCod: REF,
    ...over,
  };
}

// ─── Parse e decisão da célula ───────────────────────────────────────────────

test("célula FIPE: parse pt-BR centavo-exato igual às preenchíveis", () => {
  assert.deepEqual(lerEntrada("R$ 123.456,78", "moeda"), { ok: true, valor: 123456.78 });
  assert.deepEqual(lerEntrada("452.000", "moeda"), { ok: true, valor: 452000 });
  assert.deepEqual(lerEntrada("452000", "moeda"), { ok: true, valor: 452000 });
  assert.deepEqual(lerEntrada("", "moeda"), { ok: true, valor: null });
  assert.equal(lerEntrada("150.00", "moeda").ok, false);
  assert.equal(lerEntrada("-1", "moeda").ok, false);
});

test("decidirEdicaoFipe: número grava; vazio só apaga manual; zero recusa", () => {
  const manual = estadoFipe(mapaEstadoFipe(batch([itemFipeDigitada("C", 1000, null, AGORA)])), "C");
  const automatica = estadoFipe(mapaEstadoFipe(batch([auto("C", 1000)])), "C");
  const semFipe = estadoFipe(mapaEstadoFipe(null), "C");
  assert.deepEqual(decidirEdicaoFipe(123456.78, automatica), { acao: "gravar", preco: 123456.78 });
  assert.deepEqual(decidirEdicaoFipe(98000, semFipe), { acao: "gravar", preco: 98000 });
  assert.deepEqual(decidirEdicaoFipe(null, manual), { acao: "voltar" });
  assert.equal(decidirEdicaoFipe(null, automatica).acao, "recusar");
  assert.equal(decidirEdicaoFipe(null, semFipe).acao, "recusar");
  assert.equal(decidirEdicaoFipe(0, semFipe).acao, "recusar");
});

// ─── Confirmação em todo lugar ───────────────────────────────────────────────

test("itemFipeDigitada: manual sem referência conta como FIPE confirmada (grade, Estoque, Excel)", () => {
  const it = itemFipeDigitada("TROLLER0000000001", 123456.785, "Marcos Henrique", AGORA);
  assert.equal(it.precoFipe, 123456.79);
  assert.equal(it.score, SCORE_MANUAL);
  assert.equal(it.fipeReferencia, null);
  assert.equal(ehFipeManual(it), true);
  assert.equal(ehFipeDigitada(it), true);
  assert.equal(isFipeConfirmado(it), true);
  const b = batch([it]);
  assert.equal(precoFipeConfiavel(b, it.chassi), 123456.79);
  assert.equal(mapaFipeConfirmada(b).get(it.chassi), 123456.79);
  assert.equal(mapaFipeAntiga(b).get(it.chassi), 123456.79);
  const e = estadoFipe(mapaEstadoFipe(b), it.chassi);
  assert.deepEqual(
    { confirmada: e.confirmada, manual: e.manual, digitada: e.digitada, rotulo: e.rotulo, em: e.em },
    { confirmada: true, manual: true, digitada: true, rotulo: "Digitado por Marcos Henrique", em: AGORA.toISOString() },
  );
  assert.throws(() => itemFipeDigitada("X", 0, null, AGORA));
  // Drawer (manual COM versão/referência) não é "digitada".
  assert.equal(ehFipeDigitada(auto("D", 1, { score: SCORE_MANUAL })), false);
});

test("fipe_batch: linha digitada vai com marca/modelo/ano/referência NULL e volta confirmada do banco", () => {
  const row = fipeBatchToRow(itemFipeDigitada("HAVAL000000000001", 250000, null, AGORA), AGORA.getTime());
  assert.equal(row.fipe_marca_cod, null);
  assert.equal(row.fipe_modelo_cod, null);
  assert.equal(row.fipe_ano_cod, null);
  assert.equal(row.fipe_modelo_nome, "Digitado à mão");
  assert.equal(row.fipe_referencia, null);
  assert.equal(row.fipe_referencia_cod, null);
  assert.equal(row.score, SCORE_MANUAL);
  assert.equal(row.plausibilidade_verificada, true);
  const lido = montarBatchFipe([row as FipeBatchRow]);
  assert.ok(lido);
  assert.equal(isFipeConfirmado(lido.items[row.chassi]), true);
  assert.equal(lido.erros.length, 0, "não pode reaparecer como 'sem referência' no painel");
  // Automático continua gravando o match completo.
  const rowAuto = fipeBatchToRow(auto("A", 1000), 0);
  assert.equal(rowAuto.fipe_modelo_cod, 1);
  assert.equal(rowAuto.fipe_marca_cod, "6");
});

test("saveBatchToSupabase: aceita manual sem referência, segue recusando automático sem referência", async () => {
  const gravados: Record<string, unknown>[] = [];
  const sbFake = {
    from: () => ({
      upsert: (rows: Record<string, unknown>[]) => {
        gravados.push(...rows);
        return Promise.resolve({ error: null });
      },
    }),
  } as unknown as SupabaseClient;
  const digitada = itemFipeDigitada("Q7000000000000001", 452000, "Ana", AGORA);
  await saveBatchToSupabase(batch([digitada]), sbFake);
  assert.equal(gravados.length, 1);
  assert.equal(gravados[0].preco_fipe, 452000);
  await assert.rejects(
    () => saveBatchToSupabase(batch([auto("SEMREF", 1, { fipeReferencia: null, fipeReferenciaCod: null })]), sbFake),
    /sem referência/,
  );
});

// ─── Prioridade do manual e proteção contra o sync ───────────────────────────

test("prioridade: digitar por cima de uma FIPE automática passa a valer o valor digitado", () => {
  const ch = "AUTO0000000000001";
  const antes = batch([auto(ch, 400000)]);
  assert.equal(mapaFipeConfirmada(antes).get(ch), 400000);
  // A grade grava pelo upsert do chassi: o item manual substitui o automático.
  const depois = batch([itemFipeDigitada(ch, 415500.5, null, AGORA)]);
  assert.equal(mapaFipeConfirmada(depois).get(ch), 415500.5);
  assert.equal(estadoFipe(mapaEstadoFipe(depois), ch).manual, true);
});

const manualDigitada: FipeBatchStatusRow = {
  chassi: "DIGITADA",
  score: SCORE_MANUAL,
  plausibilidade_verificada: true,
  fipe_referencia_cod: null,
  atualizado_em: "2026-12-01T10:00:00Z",
};
const manualDrawerMesPassado: FipeBatchStatusRow = {
  chassi: "DRAWER",
  score: SCORE_MANUAL,
  plausibilidade_verificada: true,
  fipe_referencia_cod: REF - 1,
  fipe_marca_cod: "6",
  fipe_modelo_cod: 99,
  atualizado_em: "2026-11-01T10:00:00Z",
};
const autoMesPassado: FipeBatchStatusRow = { chassi: "AUTO", score: 0.9, plausibilidade_verificada: true, fipe_referencia_cod: REF - 1 };

test("sync: manual (digitado ou do drawer) nunca é pendente, nem na virada da tabela", () => {
  const vs = [veiculo({ chassi: "DIGITADA" }), veiculo({ chassi: "DRAWER" }), veiculo({ chassi: "AUTO" }), veiculo({ chassi: "NOVO" })];
  const pend = filtrarVeiculosPendentesFipe(vs, [manualDigitada, manualDrawerMesPassado, autoMesPassado], REF).map((v) => v.chassi);
  assert.deepEqual(pend, ["AUTO", "NOVO"]);
  const pendDia = filtrarVeiculosPendentesFipe(vs, [manualDigitada, manualDrawerMesPassado, autoMesPassado], REF, { agora: AGORA });
  assert.deepEqual(pendDia.map((v) => v.chassi), ["AUTO", "NOVO"]);
});

test("sync: manual nunca é rebaixado nem revalidado", async () => {
  const vs = [veiculo({ chassi: "DIGITADA" }), veiculo({ chassi: "DRAWER" })];
  const linhas = [manualDigitada, manualDrawerMesPassado];
  const r = decidirRebaixamentosFipe(
    vs,
    linhas,
    new Set(["DIGITADA", "DRAWER"]),
    { timestamp: 0, items: {}, erros: vs.map((v) => ({ chassi: v.chassi, modelo: "", motivo: "modelo-nao-encontrado" as const })), totalGrupos: 0, totalVeiculos: 2, persistenciaErro: null },
    REF,
  );
  assert.deepEqual(r.rebaixar, []);
  let pediu = false;
  const rev = await revalidarConfirmadosFipe(vs, linhas, [{ codigo: "6", nome: "Audi" }], async () => {
    pediu = true;
    return [];
  });
  assert.equal(rev.conferidos, 0);
  assert.equal(pediu, false);
});

test("runFipeBatch (browser): carro com FIPE manual no cache não passa pelo matcher", async () => {
  const ch = "MANUALCACHE000001";
  // Sem sessão de browser a persistência falha (false), mas o cache em memória fica com o manual.
  assert.equal(await upsertBatchItem(itemFipeDigitada(ch, 300000, null, AGORA)), false);
  let chamouApi = false;
  const fetchOriginal = globalThis.fetch;
  globalThis.fetch = (async () => {
    chamouApi = true;
    return new Response("{}", { status: 500 });
  }) as typeof globalThis.fetch;
  try {
    const sbFake = { from: () => ({ upsert: () => Promise.resolve({ error: null }) }) } as unknown as SupabaseClient;
    const r = await runFipeBatch([veiculo({ chassi: ch })], undefined, sbFake);
    assert.equal(r.totalVeiculos, 0);
    assert.equal(chamouApi, false);
  } finally {
    globalThis.fetch = fetchOriginal;
  }
});

// ─── Apagar volta ao automático ──────────────────────────────────────────────

test("apagar: delete só da linha manual (score >= 1,5); sem linha, o sync volta a tentar o carro", async () => {
  const filtros: [string, string, unknown][] = [];
  const sbFake = {
    from: (t: string) => {
      assert.equal(t, "fipe_batch");
      const q = {
        delete: () => q,
        eq: (c: string, v: unknown) => (filtros.push(["eq", c, v]), q),
        gte: (c: string, v: unknown) => (filtros.push(["gte", c, v]), q),
        select: () => Promise.resolve({ data: [{ chassi: "DIGITADA" }], error: null }),
      };
      return q;
    },
  } as unknown as SupabaseClient;
  assert.equal(await apagarFipeManualSupabase("DIGITADA", sbFake), 1);
  assert.deepEqual(filtros, [
    ["eq", "chassi", "DIGITADA"],
    ["gte", "score", SCORE_MANUAL],
  ]);
  // Linha apagada → o carro é pendente de novo (matcher tenta na próxima rodada).
  const pend = filtrarVeiculosPendentesFipe([veiculo({ chassi: "DIGITADA" })], [], REF, { agora: AGORA });
  assert.deepEqual(pend.map((v) => v.chassi), ["DIGITADA"]);
});
