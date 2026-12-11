import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { estadoFipe, mapaEstadoFipe, mapaFipeConfirmada, montarLinha } from "../src/lib/relatorios/linhas";
import { SCORE_MANUAL } from "../src/lib/fipe/confianca";
import { CATALOGO_ESTOQUE } from "../src/lib/export/colunas-estoque";
import type { BatchFipeItem, BatchResult } from "../src/lib/fipe/batch-tipos";
import { similaresParaAplicar } from "../src/lib/store/fipeSimilares";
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
const flags = (e: { confirmada: boolean; manual: boolean }) => ({ confirmada: e.confirmada, manual: e.manual });

describe("FIPE manual na grade", () => {
  it("sem item no batch: célula vazia e oferece Definir FIPE", () => {
    assert.equal(fipeConf.getValor(linha(null)), null);
    assert.deepEqual(flags(estadoFipe(mapaEstadoFipe(null), V.chassi)), { confirmada: false, manual: false });
  });

  it("item automático não confirmado (score baixo): ainda oferece Definir FIPE, sem selo manual", () => {
    const b = batch([{ chassi: V.chassi, precoFipe: 400000, match, score: 0.4, plausibilidadeVerificada: true, fipeReferencia: "dezembro/2026", fipeReferenciaCod: 320 }]);
    assert.equal(fipeConf.getValor(linha(b)), null);
    assert.deepEqual(flags(estadoFipe(mapaEstadoFipe(b), V.chassi)), { confirmada: false, manual: false });
  });

  it("depois do Definir FIPE (override SCORE_MANUAL, como grava o drawer): célula mostra o preço e o selo manual", () => {
    const b = batch([
      { chassi: V.chassi, precoFipe: 612345, match, score: SCORE_MANUAL, plausibilidadeVerificada: true, fipeReferencia: "dezembro/2026", fipeReferenciaCod: 320 },
    ]);
    assert.equal(SCORE_MANUAL, 1.5);
    assert.equal(fipeConf.getValor(linha(b)), 612345);
    assert.deepEqual(flags(estadoFipe(mapaEstadoFipe(b), V.chassi.toLowerCase())), { confirmada: true, manual: true });
  });

  it("FIPE automática confirmada (score 1.1): sem botão e sem selo manual", () => {
    const b = batch([
      { chassi: V.chassi, precoFipe: 598000, match, score: 1.1, plausibilidadeVerificada: true, fipeReferencia: "dezembro/2026", fipeReferenciaCod: 320 },
    ]);
    assert.equal(fipeConf.getValor(linha(b)), 598000);
    assert.deepEqual(flags(estadoFipe(mapaEstadoFipe(b), V.chassi)), { confirmada: true, manual: false });
  });
});

describe("Definir FIPE: aplicar nos parecidos só sem FIPE confirmada", () => {
  const base = { marca: "AUDI", modelo: "Q7 55 TFSI", ano_modelo: 2022, combustivel: "GASOLINA" };
  const alvo = veiculo({ ...base, chassi: "ALVO0000000000001" });
  const semItem = veiculo({ ...base, chassi: "SEMITEM0000000002" });
  const autoConf = veiculo({ ...base, chassi: "AUTOCONF000000003" });
  const manualOutro = veiculo({ ...base, chassi: "MANUAL00000000004" });
  const naoConf = veiculo({ ...base, chassi: "NAOCONF0000000005" });
  const outroAno = veiculo({ ...base, ano_modelo: 2021, chassi: "OUTROANO000000006" });
  const item = (chassi: string, score: number) =>
    ({ chassi, precoFipe: 500000, match, score, plausibilidadeVerificada: true, fipeReferencia: "dezembro/2026", fipeReferenciaCod: 320 });
  const b = batch([item(autoConf.chassi, 1.1), item(manualOutro.chassi, SCORE_MANUAL), item(naoConf.chassi, 0.3)]);

  it("nunca inclui FIPE automática confirmada nem manual de outro carro; ignora não parecidos e o próprio", () => {
    const r = similaresParaAplicar(alvo, [alvo, semItem, autoConf, manualOutro, naoConf, outroAno], b);
    assert.deepEqual(r.semFipe.map((v) => v.chassi), [semItem.chassi, naoConf.chassi]);
    assert.equal(r.comFipe, 2);
  });

  it("sem batch carregado: não propaga para nenhum parecido (não dá para saber quem tem FIPE)", () => {
    const r = similaresParaAplicar(alvo, [alvo, semItem, autoConf], null);
    assert.equal(r.semFipe.length, 0);
    assert.equal(r.comFipe, 0);
  });
});
