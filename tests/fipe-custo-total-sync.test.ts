/**
 * FIPE no sync — custo_total oficial do banco alimenta a plausibilidade.
 *
 * Bug de 10/12/2026: o sync gravava toda linha de `fipe_batch` com
 * `plausibilidade_verificada = false` porque o `custo_total` do Oracle
 * (CUSTO_TOTAL_FINAL) vem vazio pra carro em estoque. Ver
 * scripts/sync-nbs/custo-total-fipe.ts.
 */

import test from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { __resetClienteFipe, __setFipeCacheStorage } from "@/lib/fipe/service";
import { runFipeBatch, filtrarVeiculosPendentesFipe, type FipeBatchStatusRow } from "@/lib/fipe/batch";
import { isFipeConfirmado } from "@/lib/fipe/batch-tipos";
import { aplicarCustoTotalDoBanco, mapaCustoTotalPorChassi } from "../scripts/sync-nbs/custo-total-fipe";
import { veiculo } from "./_mocks";

// ─── Função pura ────────────────────────────────────────────────────────────

test("mapaCustoTotalPorChassi: ignora null, zero, negativo e chassi vazio; aceita numeric como string", () => {
  const mapa = mapaCustoTotalPorChassi([
    { chassi: "A", custo_total: 67697.23 },
    { chassi: "B", custo_total: "116250.00" },
    { chassi: "C", custo_total: null },
    { chassi: "D", custo_total: 0 },
    { chassi: "E", custo_total: -10 },
    { chassi: null, custo_total: 1000 },
  ]);
  assert.deepEqual([...mapa.entries()], [
    ["A", 67697.23],
    ["B", 116250],
  ]);
});

test("aplicarCustoTotalDoBanco: Oracle null → usa o valor do banco", () => {
  const r = aplicarCustoTotalDoBanco([veiculo({ chassi: "A", custo_total: null })], new Map([["A", 67697.23]]));
  assert.equal(r.veiculos[0].custo_total, 67697.23);
  assert.equal(r.doBanco, 1);
  assert.equal(r.semCusto, 0);
});

test("aplicarCustoTotalDoBanco: Oracle preenchido → banco (oficial COD_CUSTO=105) vence", () => {
  const original = veiculo({ chassi: "A", custo_total: 70000 });
  const r = aplicarCustoTotalDoBanco([original], new Map([["A", 67697.23]]));
  assert.equal(r.veiculos[0].custo_total, 67697.23);
  assert.equal(r.doBanco, 1);
  // Não muta a entrada.
  assert.equal(original.custo_total, 70000);
});

test("aplicarCustoTotalDoBanco: ausente no banco → mantém o do Oracle (ou segue sem custo)", () => {
  const comOracle = veiculo({ chassi: "A", custo_total: 50000 });
  const semNada = veiculo({ chassi: "B", custo_total: null });
  const r = aplicarCustoTotalDoBanco([comOracle, semNada], new Map());
  assert.equal(r.veiculos[0], comOracle);
  assert.equal(r.veiculos[1], semNada);
  assert.equal(r.veiculos[1].custo_total, null);
  assert.equal(r.doBanco, 0);
  assert.equal(r.semCusto, 1);
});

// ─── runFipeBatch com custo suprido ─────────────────────────────────────────

class MemStorage {
  private map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, v);
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
  key(i: number): string | null {
    return Array.from(this.map.keys())[i] ?? null;
  }
  get length(): number {
    return this.map.size;
  }
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

function rotaV1(url: string): Response {
  if (url.includes("/referencias")) return json([{ Codigo: 340, Mes: "dezembro/2026" }]);
  if (/\/anos\/\d+-/.test(url)) {
    return json({
      TipoVeiculo: 1,
      Valor: "R$ 275.379,00",
      Marca: "Ford",
      Modelo: "Ranger Limited",
      AnoModelo: 2024,
      Combustivel: "Diesel",
      CodigoFipe: "003498-3",
      MesReferencia: "dezembro de 2026",
      SiglaCombustivel: "D",
    });
  }
  if (url.includes("/anos")) return json([{ codigo: "2024-3", nome: "2024 Diesel" }]);
  if (url.includes("/modelos")) return json({ modelos: [{ codigo: 8000, nome: "Ranger Limited" }] });
  if (url.includes("/marcas")) return json([{ codigo: "22", nome: "Ford" }]);
  return new Response("{}", { status: 404 });
}

test("runFipeBatch: com custo_total do banco a plausibilidade é verificada e o item fica confirmado", async () => {
  const fetchOriginal = globalThis.fetch;
  __setFipeCacheStorage(new MemStorage());
  __resetClienteFipe();
  globalThis.fetch = (async (input: string | URL | Request) =>
    rotaV1(typeof input === "string" ? input : input.toString())) as typeof globalThis.fetch;
  const sbFake = {
    from: () => ({ upsert: () => Promise.resolve({ error: null }) }),
  } as unknown as SupabaseClient;
  const base = { marca: "Ford", modelo: "RANGER LIMITED", ano_modelo: 2024, combustivel: "Diesel", custo_total: null };

  try {
    const doOracle = [veiculo({ ...base, chassi: "R1" }), veiculo({ ...base, chassi: "R2" })];
    const { veiculos } = aplicarCustoTotalDoBanco(doOracle, new Map([["R1", 250_000]]));
    const r = await runFipeBatch(veiculos, undefined, sbFake);

    assert.equal(r.items.R1.plausibilidadeVerificada, true);
    assert.equal(isFipeConfirmado(r.items.R1), true);
    // Sem custo em lugar nenhum: comportamento anterior (gravado, não verificado).
    assert.equal(r.items.R2.plausibilidadeVerificada, false);
    assert.equal(isFipeConfirmado(r.items.R2), false);
  } finally {
    __setFipeCacheStorage(null);
    __resetClienteFipe();
    globalThis.fetch = fetchOriginal;
  }
});

test("runFipeBatch: ano só por vizinhança (FIPE sem 2023, grava 2024) fica em revisão, não confirma", async () => {
  const fetchOriginal = globalThis.fetch;
  __setFipeCacheStorage(new MemStorage());
  __resetClienteFipe();
  globalThis.fetch = (async (input: string | URL | Request) =>
    rotaV1(typeof input === "string" ? input : input.toString())) as typeof globalThis.fetch;
  const sbFake = {
    from: () => ({ upsert: () => Promise.resolve({ error: null }) }),
  } as unknown as SupabaseClient;
  try {
    const v = veiculo({
      chassi: "V1",
      marca: "Ford",
      modelo: "RANGER LIMITED",
      ano_modelo: 2023,
      combustivel: "Diesel",
      custo_total: 250_000,
    });
    const r = await runFipeBatch([v], undefined, sbFake);
    assert.equal(r.items.V1.match.anoNome, "2024 Diesel");
    assert.equal(r.items.V1.plausibilidadeVerificada, false);
    assert.equal(isFipeConfirmado(r.items.V1), false);
    const erro = r.erros.find((e) => e.chassi === "V1");
    assert.equal(erro?.motivo, "revisao-recomendada");
    assert.match(erro?.detalhe ?? "", /ano vizinho/);
  } finally {
    __setFipeCacheStorage(null);
    __resetClienteFipe();
    globalThis.fetch = fetchOriginal;
  }
});

// ─── Linhas já gravadas hoje sem verificação não ficam presas ───────────────

test("linha de hoje com score ok e plausibilidade=false: pulada hoje, retentada amanhã", () => {
  const v = [veiculo({ chassi: "T1", custo_total: 67697.23 })];
  const batch: FipeBatchStatusRow[] = [
    {
      chassi: "T1",
      score: 0.9,
      plausibilidade_verificada: false,
      fipe_referencia_cod: 340,
      atualizado_em: "2026-12-10T21:00:00Z",
    },
  ];
  // Não confirmada → continua pendente na referência.
  assert.deepEqual(filtrarVeiculosPendentesFipe(v, batch, 340).map((x) => x.chassi), ["T1"]);
  // Mesmo dia (Brasília): retentativa diária segura.
  assert.deepEqual(filtrarVeiculosPendentesFipe(v, batch, 340, { agora: new Date("2026-12-10T23:00:00Z") }), []);
  // Dia seguinte: volta.
  assert.deepEqual(
    filtrarVeiculosPendentesFipe(v, batch, 340, { agora: new Date("2026-12-11T12:00:00Z") }).map((x) => x.chassi),
    ["T1"],
  );
});
