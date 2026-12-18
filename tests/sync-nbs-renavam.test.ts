/**
 * RENAVAM do sync (066): payload do upsert em `veiculo_renavam` — dedupe por chassi, trim,
 * linha vazia ignorada, chassi = o do VeiculoParsed da mesma linha.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { montarPayloadRenavam, paresRenavam } from "../scripts/sync-nbs/renavam";
import { chassiDaLinha, mapearVeiculos } from "../scripts/sync-nbs/mapear-veiculo";

const AGORA = new Date("2026-12-18T12:00:00.000Z");
const VISTO = AGORA.toISOString();

describe("montarPayloadRenavam", () => {
  it("faz trim do RENAVAM e do chassi", () => {
    const r = montarPayloadRenavam([{ chassi: " 9BWZZZ377VT004251 ", renavam: "  00123456789 " }], AGORA);
    assert.deepEqual(r, [{ chassi: "9BWZZZ377VT004251", renavam: "00123456789", visto_em: VISTO }]);
  });

  it("ignora RENAVAM vazio, só espaço, nulo e chassi vazio (nunca grava nulo)", () => {
    const r = montarPayloadRenavam(
      [
        { chassi: "A1", renavam: null },
        { chassi: "A2", renavam: undefined },
        { chassi: "A3", renavam: "   " },
        { chassi: "A4", renavam: "" },
        { chassi: "", renavam: "12345678900" },
        { chassi: null, renavam: "12345678900" },
        { chassi: "A5", renavam: "98765432100" },
      ],
      AGORA,
    );
    assert.deepEqual(r, [{ chassi: "A5", renavam: "98765432100", visto_em: VISTO }]);
    assert.ok(r.every((l) => l.renavam !== null && l.renavam !== ""));
  });

  it("deduplica por chassi (última ocorrência vence)", () => {
    const r = montarPayloadRenavam(
      [
        { chassi: "X", renavam: "111" },
        { chassi: "Y", renavam: "222" },
        { chassi: "X", renavam: "333" },
      ],
      AGORA,
    );
    assert.equal(r.length, 2);
    assert.equal(r.find((l) => l.chassi === "X")?.renavam, "333");
  });

  it("linha repetida vazia não apaga a anterior com valor", () => {
    const r = montarPayloadRenavam([{ chassi: "X", renavam: "111" }, { chassi: "X", renavam: null }], AGORA);
    assert.deepEqual(r, [{ chassi: "X", renavam: "111", visto_em: VISTO }]);
  });

  it("aceita RENAVAM numérico do driver e não manda colunas geradas/trigger", () => {
    const [l] = montarPayloadRenavam([{ chassi: "X", renavam: 12345678900 }], AGORA);
    assert.deepEqual(Object.keys(l).sort(), ["chassi", "renavam", "visto_em"]);
    assert.equal(l.renavam, "12345678900");
  });

  it("lista vazia = nada a gravar", () => {
    assert.deepEqual(montarPayloadRenavam([], AGORA), []);
  });
});

describe("paresRenavam", () => {
  it("tira o chassi da própria linha, igual ao chassi que o mapeador grava em veiculos", () => {
    const rows: Record<string, unknown>[] = [
      { CHASSI: " ABC ", RENAVAM: "111", COD_EMPRESA: 2 },
      { CHASSI: null, CHASSI_COMPLETO: "DEF", RENAVAM: " 222 ", COD_EMPRESA: 2 },
      { NUM_CHASSI: "GHI", RENAVAM: null, COD_EMPRESA: 2 },
    ];
    const pares = paresRenavam(rows);
    assert.deepEqual(pares.map((p) => p.chassi), ["ABC", "DEF", "GHI"]);
    assert.deepEqual(
      pares.map((p) => p.chassi),
      mapearVeiculos(rows).veiculos.map((v) => v.chassi),
    );
    assert.deepEqual(montarPayloadRenavam(pares, AGORA), [
      { chassi: "ABC", renavam: "111", visto_em: VISTO },
      { chassi: "DEF", renavam: "222", visto_em: VISTO },
    ]);
  });

  it("não depende da ordem/tamanho de outra lista (sem junção por índice)", () => {
    const rows = [{ CHASSI: "B", RENAVAM: "2" }, { CHASSI: "A", RENAVAM: "1" }];
    assert.deepEqual(paresRenavam([...rows].reverse()).map((p) => p.chassi), ["A", "B"]);
    assert.equal(chassiDaLinha({ RENAVAM: "1" }), "");
    assert.deepEqual(montarPayloadRenavam(paresRenavam([{ RENAVAM: "1" }]), AGORA), []);
  });
});
