import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { estadoFipe, mapaEstadoFipe, mapaFipeConfirmada, montarLinha } from "../src/lib/relatorios/linhas";
import { SCORE_MANUAL } from "../src/lib/fipe/confianca";
import { CATALOGO_ESTOQUE } from "../src/lib/export/colunas-estoque";
import type { BatchFipeItem, BatchResult } from "../src/lib/fipe/batch-tipos";
import { veiculo } from "./_mocks";

const V = veiculo({ chassi: "9BWZZZ377VT004251", placa: "QXR2H77", modelo: "Q7 55 TFSI" });

const match = { marcaCod: "6", marcaNome: "Audi", modeloCod: 1, modeloNome: "Q7", anoCod: "2022-1", anoNome: "2022 Gasolina" };
const batch = (items: BatchFipeItem[]): BatchResult => ({
  timestamp: 0,
  items: Object.fromEntries(items.map((i) => [i.chassi, i])),
  erros: [],
  totalGrupos: 0,
  totalVeiculos: items.length,
  persistenciaErro: null,
});
const linha = (b: BatchResult | null) =>
  montarLinha(V, { nomeLoja: () => "AEROPORTO", fipe: new Map(), fipeConfirmada: mapaFipeConfirmada(b), aaPorPlaca: new Map() });
const fipeConf = CATALOGO_ESTOQUE.get("fipe_confirmada")!;

describe("FIPE manual na grade", () => {
  it("sem item no batch: célula vazia e oferece Definir FIPE", () => {
    assert.equal(fipeConf.getValor(linha(null)), null);
    assert.deepEqual(estadoFipe(mapaEstadoFipe(null), V.chassi), { confirmada: false, manual: false });
  });

  it("item automático não confirmado (score baixo): ainda oferece Definir FIPE, sem selo manual", () => {
    const b = batch([{ chassi: V.chassi, precoFipe: 400000, match, score: 0.4, plausibilidadeVerificada: true, fipeReferencia: "dezembro/2026", fipeReferenciaCod: 320 }]);
    assert.equal(fipeConf.getValor(linha(b)), null);
    assert.deepEqual(estadoFipe(mapaEstadoFipe(b), V.chassi), { confirmada: false, manual: false });
  });

  it("depois do Definir FIPE (override SCORE_MANUAL, como grava o drawer): célula mostra o preço e o selo manual", () => {
    const b = batch([
      { chassi: V.chassi, precoFipe: 612345, match, score: SCORE_MANUAL, plausibilidadeVerificada: true, fipeReferencia: "dezembro/2026", fipeReferenciaCod: 320 },
    ]);
    assert.equal(SCORE_MANUAL, 1.5);
    assert.equal(fipeConf.getValor(linha(b)), 612345);
    assert.deepEqual(estadoFipe(mapaEstadoFipe(b), V.chassi.toLowerCase()), { confirmada: true, manual: true });
  });
});
