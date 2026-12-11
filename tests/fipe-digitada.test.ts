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
  gravarItemManual,
  loadCachedBatch,
  reconsultarManuaisComVersao,
  registrarFalhasReconsulta,
  revalidarConfirmadosFipe,
  runFipeBatch,
  upsertBatchItem,
  voltarFipeAutomatica,
  type FipeBatchStatusRow,
} from "@/lib/fipe/batch";
import { FipeLimiteTaxaError } from "@/lib/fipe/service";
import { nomeDoEmail } from "@/lib/relatorios/queries";
import { apagarFipeManualSupabase, atualizarManualReconsultado, ehErroPermissao, saveBatchToSupabase } from "@/lib/data/fipe-batch";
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
  // Mais de 2 casas em moeda é recusado (não arredonda em silêncio).
  assert.equal(lerEntrada("1,234", "moeda").ok, false);
  assert.equal(lerEntrada("123.456,789", "moeda").ok, false);
  assert.deepEqual(lerEntrada("150,25", "moeda"), { ok: true, valor: 150.25 });
  assert.deepEqual(lerEntrada("1,234", "numero"), { ok: true, valor: 1.23 });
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

// ─── Permissão, "nada apagado", autoria ───────────────────────────────────────

const sbUpsert = (error: { code?: string; message: string } | null) =>
  ({ from: () => ({ upsert: () => Promise.resolve({ error }) }) }) as unknown as SupabaseClient;

test("ehErroPermissao: 42501, RLS e permission denied; outros erros não", () => {
  assert.equal(ehErroPermissao({ code: "42501", message: "x" }), true);
  assert.equal(ehErroPermissao({ message: 'new row violates row-level security policy for table "fipe_batch"' }), true);
  assert.equal(ehErroPermissao({ message: "permission denied for table fipe_batch" }), true);
  assert.equal(ehErroPermissao({ code: "23505", message: "duplicate key" }), false);
  assert.equal(ehErroPermissao(null), false);
});

test("sem permissão ao gravar: desfaz o update otimista (volta o valor anterior do cache)", async () => {
  const ch = "PERM0000000000001";
  assert.equal(await gravarItemManual(auto(ch, 400000), sbUpsert(null)), "ok");
  assert.equal(loadCachedBatch()?.items[ch]?.precoFipe, 400000);
  const r = await gravarItemManual(itemFipeDigitada(ch, 500000, null, AGORA), sbUpsert({ code: "42501", message: "permission denied" }));
  assert.equal(r, "sem-permissao");
  assert.equal(loadCachedBatch()?.items[ch]?.precoFipe, 400000);
  assert.equal(loadCachedBatch()?.items[ch]?.score, 0.9);
  // Carro que não tinha item: some do cache.
  const novo = "PERM0000000000002";
  assert.equal(await gravarItemManual(itemFipeDigitada(novo, 1000, null, AGORA), sbUpsert({ message: "new row violates row-level security policy" })), "sem-permissao");
  assert.equal(loadCachedBatch()?.items[novo], undefined);
  // Erro genérico: mantém o otimista (badge "só nesta aba").
  assert.equal(await gravarItemManual(itemFipeDigitada(novo, 1000, null, AGORA), sbUpsert({ message: "timeout" })), "falhou");
  assert.equal(loadCachedBatch()?.items[novo]?.precoFipe, 1000);
});

test("voltar ao automático com 0 linhas apagadas: devolve 'nada' e não tira o manual do cache", async () => {
  const ch = "NADA0000000000001";
  assert.equal(await gravarItemManual(itemFipeDigitada(ch, 77000, null, AGORA), sbUpsert(null)), "ok");
  const del = (linhas: { chassi: string }[]) => {
    const q = { delete: () => q, eq: () => q, gte: () => q, select: () => Promise.resolve({ data: linhas, error: null }) };
    return { from: () => q } as unknown as SupabaseClient;
  };
  // A releitura do banco falha aqui (sem sessão) e mantém o cache: o manual continua aparecendo.
  assert.equal(await voltarFipeAutomatica(ch, del([])), "nada");
  assert.equal(loadCachedBatch()?.items[ch]?.precoFipe, 77000);
  assert.equal(await voltarFipeAutomatica(ch, del([{ chassi: ch }])), "apagado");
  assert.equal(loadCachedBatch()?.items[ch], undefined);
});

test("autoria: nunca grava o e-mail inteiro", () => {
  assert.equal(nomeDoEmail("marcos.jesus@navesa.com.br"), "marcos.jesus");
  assert.equal(nomeDoEmail(null), null);
  assert.equal(nomeDoEmail(""), null);
});

// ─── Virada da tabela: Definir FIPE acompanha, digitada congela ───────────────

test("reconsultarManuaisComVersao: drawer ganha o preço do mês novo da MESMA versão; digitada fica congelada", async () => {
  const REF_NOVA = { codigo: REF + 1, mes: "janeiro/2027" };
  const drawer: FipeBatchStatusRow = {
    chassi: "DRAWER",
    score: SCORE_MANUAL,
    plausibilidade_verificada: true,
    fipe_referencia_cod: REF,
    fipe_marca_cod: "6",
    fipe_marca_nome: "Audi",
    fipe_modelo_cod: 99,
    fipe_modelo_nome: "Q7 55 TFSI",
    fipe_ano_cod: "2022-1",
    fipe_ano_nome: "2022 Gasolina",
  };
  const falha: FipeBatchStatusRow = { ...drawer, chassi: "FALHA" };
  const emDia: FipeBatchStatusRow = { ...drawer, chassi: "EMDIA", fipe_referencia_cod: REF_NOVA.codigo };
  const foraEstoque: FipeBatchStatusRow = { ...drawer, chassi: "VENDIDO" };
  const automatico: FipeBatchStatusRow = { ...drawer, chassi: "AUTO", score: 0.9 };
  const vs = ["DRAWER", "FALHA", "EMDIA", "DIGITADA", "AUTO"].map((c) => veiculo({ chassi: c }));
  const pedidos: string[] = [];
  const r = await reconsultarManuaisComVersao(
    vs,
    [drawer, falha, emDia, foraEstoque, automatico, manualDigitada],
    REF_NOVA,
    async (marca, modelo, ano) => {
      pedidos.push(`${marca}/${modelo}/${ano}`);
      if (pedidos.length === 2) throw new Error("FIPE fora do ar");
      return { Valor: "R$ 612.345,67" };
    },
    AGORA,
  );
  assert.deepEqual(pedidos, ["6/99/2022-1", "6/99/2022-1"], "só DRAWER e FALHA; digitada, em dia, vendido e automático não");
  assert.equal(r.itens.length, 1);
  assert.deepEqual(r.itens[0].lido, { refCod: REF, modeloCod: 99 });
  const it = r.itens[0].item;
  assert.equal(it.chassi, "DRAWER");
  assert.equal(it.precoFipe, 612345.67);
  assert.equal(it.score, SCORE_MANUAL);
  assert.equal(it.fipeReferencia, "janeiro/2027");
  assert.equal(it.fipeReferenciaCod, REF_NOVA.codigo);
  assert.deepEqual(it.match, { marcaCod: "6", marcaNome: "Audi", modeloCod: 99, modeloNome: "Q7 55 TFSI", anoCod: "2022-1", anoNome: "2022 Gasolina" });
  assert.equal(isFipeConfirmado(it), true);
  // Falha: sem item (a linha fica com o preço antigo) e sem rebaixar.
  assert.deepEqual(r.falhas.map((f) => f.chassi), ["FALHA"]);
  assert.equal(r.interrompidoPorLimite, null);

  // Falhou hoje: no máximo 1 tentativa por carro por dia (Brasília) nesta referência.
  const tent = registrarFalhasReconsulta({}, r.falhas, REF_NOVA.codigo, AGORA);
  const pedidos2: string[] = [];
  const obter = async (m: string) => (pedidos2.push(m), { Valor: "R$ 1.000,00" });
  const mesmoDia = await reconsultarManuaisComVersao(vs, [falha], REF_NOVA, obter, new Date("2026-12-11T22:00:00Z"), tent);
  assert.equal(pedidos2.length, 0);
  assert.equal(mesmoDia.itens.length, 0);
  const amanha = await reconsultarManuaisComVersao(vs, [falha], REF_NOVA, obter, new Date("2026-12-12T12:00:00Z"), tent);
  assert.equal(amanha.itens.length, 1);

  // 429 para a reconsulta; o resto fica pra próxima rodada.
  const r429 = await reconsultarManuaisComVersao(vs, [drawer, falha], REF_NOVA, async () => {
    throw new FipeLimiteTaxaError("https://fipe/x", "429", null);
  }, AGORA);
  assert.equal(r429.itens.length, 0);
  assert.equal(r429.falhas.length, 0);
  assert.match(r429.interrompidoPorLimite ?? "", /interrompida/);
});

test("atualizarManualReconsultado: UPDATE condicional (manual + ref/modelo lidos), nunca upsert", async () => {
  const chamadas: { op: string; args: unknown[] }[] = [];
  let linhas: { chassi: string }[] = [{ chassi: "DRAWER" }];
  const q = {
    update: (...a: unknown[]) => (chamadas.push({ op: "update", args: a }), q),
    upsert: (...a: unknown[]) => (chamadas.push({ op: "upsert", args: a }), q),
    eq: (...a: unknown[]) => (chamadas.push({ op: "eq", args: a }), q),
    gte: (...a: unknown[]) => (chamadas.push({ op: "gte", args: a }), q),
    select: () => Promise.resolve({ data: linhas, error: null }),
  };
  const sb = { from: () => q } as unknown as SupabaseClient;
  const item: BatchFipeItem = {
    ...auto("DRAWER", 612345.67, { score: SCORE_MANUAL, fipeReferencia: "janeiro/2027", fipeReferenciaCod: REF + 1 }),
    atualizadoEm: AGORA.toISOString(),
  };
  assert.equal(await atualizarManualReconsultado(sb, item, { refCod: REF, modeloCod: 1 }), 1);
  assert.equal(chamadas.some((c) => c.op === "upsert"), false);
  const patch = chamadas.find((c) => c.op === "update")?.args[0] as Record<string, unknown>;
  assert.equal(patch.preco_fipe, 612345.67);
  assert.equal(patch.fipe_referencia_cod, REF + 1);
  assert.equal(patch.score, SCORE_MANUAL);
  assert.equal("chassi" in patch, false);
  assert.deepEqual(
    chamadas.filter((c) => c.op !== "update").map((c) => c.args),
    [
      ["chassi", "DRAWER"],
      ["score", SCORE_MANUAL],
      ["fipe_referencia_cod", REF],
      ["fipe_modelo_cod", 1],
    ],
  );
  // Linha apagada/editada no meio da rodada: o filtro não casa, 0 linhas, nada recriado.
  linhas = [];
  assert.equal(await atualizarManualReconsultado(sb, item, { refCod: REF, modeloCod: 1 }), 0);
});

test("sem permissão: totalVeiculos volta ao valor anterior", async () => {
  const ch = "TOTAL000000000001";
  assert.equal(await gravarItemManual(auto(ch, 1000), sbUpsert(null)), "ok");
  const antes = loadCachedBatch()?.totalVeiculos;
  assert.equal(await gravarItemManual(itemFipeDigitada("TOTAL000000000002", 2000, null, AGORA), sbUpsert({ code: "42501", message: "x" })), "sem-permissao");
  assert.equal(loadCachedBatch()?.totalVeiculos, antes);
});
