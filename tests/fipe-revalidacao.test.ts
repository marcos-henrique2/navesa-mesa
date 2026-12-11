/**
 * Revalidação das linhas FIPE já confirmadas (sync) e rebaixamento das que o
 * matcher atual não sustenta mais.
 *
 * Sem isto uma correção do matcher só chegava ao relatório na virada da tabela
 * (o sync pula quem está confirmado na referência corrente), e quem passava a
 * "sem match" nunca era limpo — o upsert só grava itens novos.
 */
import test from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  revalidarConfirmadosFipe,
  decidirRebaixamentosFipe,
  SCORE_MANUAL,
  isFipeConfirmado,
  type BatchResult,
  type FipeBatchStatusRow,
} from "@/lib/fipe/batch";
import { FipeLimiteTaxaError } from "@/lib/fipe/service";
import { rebaixarLinhasFipe } from "@/lib/data/fipe-batch";
import { fipeBatchFromRow, montarBatchFipe, type FipeBatchRow } from "@/lib/data/mappers/fipe-batch";
import type { FipeMarca, FipeModelo } from "@/lib/fipe/types";
import { veiculo } from "./_mocks";

const REF = 340;
const MARCAS: FipeMarca[] = [
  { codigo: "22", nome: "Ford" },
  { codigo: "59", nome: "VW - VolksWagen" },
];
const RANGER: FipeModelo[] = [
  { codigo: 1, nome: "Ranger XLS 2.2 4x2 CD Diesel Aut." },
  { codigo: 2, nome: "Ranger XLS 2.2 4x4 CD Diesel Aut." },
  { codigo: 3, nome: "Ranger XLT 3.2 20V 4x4 CD Diesel Aut." },
];
const AMAROK: FipeModelo[] = [{ codigo: 10, nome: "AMAROK Hig.ULTIMATE CD 2.0 4x4 Dies. Aut" }];

function linha(chassi: string, over: Partial<FipeBatchStatusRow> = {}): FipeBatchStatusRow {
  return {
    chassi,
    score: 0.9,
    plausibilidade_verificada: true,
    fipe_referencia_cod: REF,
    atualizado_em: "2026-12-10T11:00:00Z",
    fipe_marca_cod: "22",
    fipe_modelo_cod: 2,
    ...over,
  };
}

function resultado(over: Partial<BatchResult> = {}): BatchResult {
  return { timestamp: Date.now(), items: {}, erros: [], totalGrupos: 0, totalVeiculos: 0, persistenciaErro: null, ...over };
}

test("revalidarConfirmadosFipe: mantém o que o matcher sustenta, desconfia do resto", async () => {
  const veiculos = [
    // Linha certa (4x4) — fica.
    veiculo({ chassi: "CERTO", marca: "Ford Autos", modelo: "RANGER 2.2 XLS 4X4 CD 16V DIESEL 4P AUTOMATICO" }),
    // Gravado como 4x2 pelo matcher antigo — o atual escolhe o 4x4: reprocessa.
    veiculo({ chassi: "TROCOU", marca: "Ford Autos", modelo: "RANGER 2.2 XLS 4X4 CD 16V DIESEL 4P AUTOMATICO" }),
    // Só existe "Hig.ULTIMATE" — o matcher atual não acha match seguro.
    veiculo({ chassi: "SEM-MATCH", marca: "VolksWagen", modelo: "AMAROK 2.0 HIGHLINE 4X4 CD 16V TURBO INTERCOOLER D" }),
    // Override manual: nunca revalidado, mesmo o matcher discordando.
    veiculo({ chassi: "MANUAL", marca: "Ford Autos", modelo: "RANGER 2.2 XLS 4X4 CD 16V DIESEL 4P AUTOMATICO" }),
    // Não confirmado: não é assunto da revalidação.
    veiculo({ chassi: "BAIXO", marca: "Ford Autos", modelo: "RANGER 2.2 XLS 4X4 CD 16V DIESEL 4P AUTOMATICO" }),
  ];
  const batch = [
    linha("CERTO"),
    linha("TROCOU", { fipe_modelo_cod: 1 }),
    linha("SEM-MATCH", { fipe_marca_cod: "59", fipe_modelo_cod: 10 }),
    linha("MANUAL", { fipe_modelo_cod: 3, score: SCORE_MANUAL }),
    linha("BAIXO", { score: 0.4 }),
  ];
  const pedidas: string[] = [];
  const r = await revalidarConfirmadosFipe(veiculos, batch, MARCAS, async (cod) => {
    pedidas.push(cod);
    return cod === "22" ? RANGER : AMAROK;
  });
  assert.deepEqual([...r.desconfiados].sort(), ["SEM-MATCH", "TROCOU"]);
  assert.deepEqual(r.reprocessar.map((v) => v.chassi).sort(), ["SEM-MATCH", "TROCOU"]);
  assert.equal(r.conferidos, 3);
  // Uma lista por marca, não uma por carro.
  assert.deepEqual(pedidas.sort(), ["22", "59"]);
  assert.equal(r.interrompidoPorLimite, null);
});

test("revalidarConfirmadosFipe: 429 ao baixar lista para e mantém o resto como está", async () => {
  const veiculos = [veiculo({ chassi: "A", marca: "Ford Autos", modelo: "RANGER 2.2 XLS 4X4 CD 16V DIESEL 4P AUTOMATICO" })];
  const r = await revalidarConfirmadosFipe(veiculos, [linha("A", { fipe_modelo_cod: 1 })], MARCAS, async () => {
    throw new FipeLimiteTaxaError("https://x", "", null);
  });
  assert.equal(r.desconfiados.size, 0);
  assert.ok(r.interrompidoPorLimite);
});

test("revalidarConfirmadosFipe: marca que resolve pra outra também é desconfiada", async () => {
  const veiculos = [veiculo({ chassi: "A", marca: "Ford Autos", modelo: "RANGER 2.2 XLS 4X4 CD 16V DIESEL 4P AUTOMATICO" })];
  const r = await revalidarConfirmadosFipe(veiculos, [linha("A", { fipe_marca_cod: "59" })], MARCAS, async () => RANGER);
  assert.deepEqual([...r.desconfiados], ["A"]);
});

test("decidirRebaixamentosFipe: só rebaixa confirmado sem preço novo; virada de mês preserva falha de API", () => {
  const processados = ["DESC-SEM-ITEM", "DESC-COM-ITEM", "DESC-429", "VIRADA-SEM-MODELO", "VIRADA-429", "VIRADA-API", "NOVO"].map(
    (c) => veiculo({ chassi: c }),
  );
  const batch = [
    linha("DESC-SEM-ITEM"),
    linha("DESC-COM-ITEM"),
    linha("DESC-429"),
    linha("VIRADA-SEM-MODELO", { fipe_referencia_cod: 339 }),
    linha("VIRADA-429", { fipe_referencia_cod: 339 }),
    linha("VIRADA-API", { fipe_referencia_cod: 339 }),
  ];
  const desconfiados = new Set(["DESC-SEM-ITEM", "DESC-COM-ITEM", "DESC-429"]);
  const item = {
    chassi: "DESC-COM-ITEM",
    precoFipe: 100,
    match: { marcaCod: "22", marcaNome: "Ford", modeloCod: 2, modeloNome: "x", anoCod: "a", anoNome: "a" },
    score: 0.9,
    plausibilidadeVerificada: true,
    fipeReferencia: "dezembro/2026",
    fipeReferenciaCod: REF,
  };
  const res = resultado({
    items: { "DESC-COM-ITEM": item },
    erros: [
      { chassi: "DESC-SEM-ITEM", modelo: "", motivo: "ano-nao-encontrado" },
      { chassi: "DESC-429", modelo: "", motivo: "limite-taxa" },
      { chassi: "VIRADA-SEM-MODELO", modelo: "", motivo: "modelo-nao-encontrado" },
      { chassi: "VIRADA-429", modelo: "", motivo: "limite-taxa" },
      { chassi: "VIRADA-API", modelo: "", motivo: "erro-api" },
      { chassi: "NOVO", modelo: "", motivo: "modelo-nao-encontrado" },
    ],
  });
  const d = decidirRebaixamentosFipe(processados, batch, desconfiados, res, REF);
  assert.deepEqual(d.rebaixar.sort(), ["DESC-429", "DESC-SEM-ITEM", "VIRADA-SEM-MODELO"]);
  // O 429 não chegou a consultar: rebaixa sem carimbar "tentado hoje".
  assert.deepEqual(d.semConsulta, ["DESC-429"]);
  // Gravação falhou: o item novo não chegou ao banco — o desconfiado é rebaixado.
  const falhou = { ...res, persistenciaErro: "boom" };
  assert.ok(decidirRebaixamentosFipe(processados, batch, desconfiados, falhou, REF).rebaixar.includes("DESC-COM-ITEM"));
});

test("rebaixarLinhasFipe: score revogado + plausibilidade false, em lotes; linha sai do relatório", async () => {
  const chamadas: { patch: Record<string, unknown>; chassis: string[] }[] = [];
  const sbFake = {
    from: () => ({
      update: (patch: Record<string, unknown>) => ({
        in: async (_col: string, chassis: string[]) => {
          chamadas.push({ patch, chassis });
          return { error: null };
        },
      }),
    }),
  } as unknown as SupabaseClient;
  const chassis = Array.from({ length: 150 }, (_, i) => `C${i}`);
  await rebaixarLinhasFipe(sbFake, chassis, new Date("2026-12-12T10:00:00Z"));
  assert.equal(chamadas.length, 2);
  assert.equal(chamadas[0].patch.score, 0);
  assert.equal(chamadas[0].patch.plausibilidade_verificada, false);
  assert.equal(chamadas[0].patch.atualizado_em, "2026-12-12T10:00:00.000Z");
  // Sem consulta (429): não carimba atualizado_em.
  chamadas.length = 0;
  await rebaixarLinhasFipe(sbFake, ["X"], null);
  assert.equal("atualizado_em" in chamadas[0].patch, false);

  const row: FipeBatchRow = {
    chassi: "C0",
    preco_fipe: 150000,
    fipe_marca_cod: "22",
    fipe_marca_nome: "Ford",
    fipe_modelo_cod: 1,
    fipe_modelo_nome: "Ranger XLS 2.2 4x2 CD Diesel Aut.",
    fipe_ano_cod: "2022-3",
    fipe_ano_nome: "2022 Diesel",
    score: 0,
    plausibilidade_verificada: false,
    fipe_referencia: "dezembro/2026",
    fipe_referencia_cod: REF,
    atualizado_em: "2026-12-12T10:00:00Z",
  };
  assert.equal(isFipeConfirmado(fipeBatchFromRow(row)), false);
  const erro = montarBatchFipe([row])?.erros[0];
  assert.match(erro?.detalhe ?? "", /revogado/);
});

test("revalidarConfirmadosFipe: divergência em massa (> 30%) suspende tudo — provável fonte, não matcher", async () => {
  const veiculos = Array.from({ length: 25 }, (_, i) =>
    veiculo({ chassi: `V${i}`, marca: "Ford Autos", modelo: "RANGER 2.2 XLS 4X4 CD 16V DIESEL 4P AUTOMATICO" }),
  );
  // 10 de 25 gravados com o código "errado" (ex.: código v2 × v1): 40%.
  const batch = veiculos.map((v, i) => linha(v.chassi, { fipe_modelo_cod: i < 10 ? 999 : 2 }));
  const r = await revalidarConfirmadosFipe(veiculos, batch, MARCAS, async () => RANGER);
  assert.equal(r.conferidos, 25);
  assert.equal(r.desconfiados.size, 0);
  assert.equal(r.reprocessar.length, 0);
  assert.match(r.suspeita ?? "", /suspensa/);
  // Abaixo do teto, segue normal.
  const batch2 = veiculos.map((v, i) => linha(v.chassi, { fipe_modelo_cod: i < 5 ? 999 : 2 }));
  const r2 = await revalidarConfirmadosFipe(veiculos, batch2, MARCAS, async () => RANGER);
  assert.equal(r2.desconfiados.size, 5);
  assert.equal(r2.suspeita, null);
});

test("revalidarConfirmadosFipe: candidato seguro que não é o 1º sustenta só com o ano EXATO gravado", async () => {
  const lista: FipeModelo[] = [
    { codigo: 2, nome: "Ranger XLS 2.2 4x4 CD Diesel Aut." },
    { codigo: 4, nome: "Ranger XLS 2.2 4x4 CD Diesel" },
  ];
  const base = { marca: "Ford Autos", modelo: "RANGER 2.2 XLS 4X4 CD 16V DIESEL 4P AUTOMATICO", ano_modelo: 2022 };
  const veiculos = [veiculo({ ...base, chassi: "EXATO" }), veiculo({ ...base, chassi: "VIZINHO" })];
  const batch = [
    linha("EXATO", { fipe_modelo_cod: 4, fipe_ano_nome: "2022 Diesel" }),
    linha("VIZINHO", { fipe_modelo_cod: 4, fipe_ano_nome: "2023 Diesel" }),
  ];
  const r = await revalidarConfirmadosFipe(veiculos, batch, MARCAS, async () => lista);
  assert.deepEqual([...r.desconfiados], ["VIZINHO"]);
});

test("revalidarConfirmadosFipe: forcar ignora o teto de divergência (FIPE_REVALIDAR_FORCAR=1)", async () => {
  const veiculos = Array.from({ length: 25 }, (_, i) =>
    veiculo({ chassi: `F${i}`, marca: "Ford Autos", modelo: "RANGER 2.2 XLS 4X4 CD 16V DIESEL 4P AUTOMATICO" }),
  );
  const batch = veiculos.map((v, i) => linha(v.chassi, { fipe_modelo_cod: i < 10 ? 999 : 2 }));
  const r = await revalidarConfirmadosFipe(veiculos, batch, MARCAS, async () => RANGER, { forcar: true });
  assert.equal(r.suspeita, null);
  assert.equal(r.desconfiados.size, 10);
});
