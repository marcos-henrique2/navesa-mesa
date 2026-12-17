/**
 * Venda de passagem anterior (reentrada): a venda antiga preservada em `vendas` não pode marcar
 * como vendido um carro que está de novo no estoque. Regra única em
 * `@/lib/vendas/passagem-anterior`, usada pela Conferência, pelo importador e pelos anúncios.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { diaDaData, ehVendaDePassagemAnterior } from "@/lib/vendas/passagem-anterior";
import { classificarConferencia, type EntradaConferencia, type VendaRefConferencia } from "@/lib/conferencia-auto-avaliar/classificar";
import { montarPreviewPuro, type PreviewInputs, type SubidoRef } from "@/lib/repasses/import-auto-avaliar";

describe("ehVendaDePassagemAnterior", () => {
  it("venda de dia anterior à entrada atual = passagem antiga", () => {
    assert.equal(ehVendaDePassagemAnterior("2026-10-08", "2026-11-04"), true);
  });
  it("venda no dia da entrada ou depois conta", () => {
    assert.equal(ehVendaDePassagemAnterior("2026-11-04", "2026-11-04"), false);
    assert.equal(ehVendaDePassagemAnterior("2026-12-01", "2026-11-04"), false);
  });
  it("sem uma das datas, a venda conta (conservador)", () => {
    assert.equal(ehVendaDePassagemAnterior(null, "2026-11-04"), false);
    assert.equal(ehVendaDePassagemAnterior("2026-10-08", null), false);
    assert.equal(ehVendaDePassagemAnterior("2026-10-08", undefined), false);
  });
  it("timestamptz vira o dia de Brasília (23h de 03/11 BRT ainda é antes de 04/11)", () => {
    assert.equal(diaDaData("2026-11-04T02:00:00Z"), "2026-11-03");
    assert.equal(ehVendaDePassagemAnterior("2026-11-04T02:00:00Z", "2026-11-04T03:00:00+00:00"), true);
    assert.equal(diaDaData("lixo"), null);
  });
});

function entrada(placa_norm: string): EntradaConferencia {
  return { linha: 2, loja: "NAVESA - GO/MATRIZ", placa_raw: placa_norm, placa_norm, marca: "FORD", modelo: "RANGER" };
}
const VENDA: VendaRefConferencia = { valor_venda: 95000, data_venda: "2026-10-08", cliente_nome: "X", vendedor_nome: "Y" };

describe("classificarConferencia — reentrada", () => {
  it("carro no estoque com venda ANTERIOR à entrada atual → ESTOQUE, sem venda", () => {
    const r = classificarConferencia(
      [entrada("ABC1D23")],
      new Map([["ABC1D23", VENDA]]),
      new Set(["ABC1D23"]),
      new Map([["ABC1D23", "2026-11-04T03:00:00+00:00"]]),
    );
    assert.equal(r.itens[0].status, "estoque");
    assert.equal(r.itens[0].venda, null);
    assert.deepEqual(r.resumo, { total: 1, vendidos: 0, em_estoque: 1, nao_encontrados: 0 });
  });

  it("venda no dia da entrada ou depois continua VENDIDO (sync atrasado)", () => {
    const r = classificarConferencia(
      [entrada("ABC1D23")],
      new Map([["ABC1D23", { ...VENDA, data_venda: "2026-11-05" }]]),
      new Set(["ABC1D23"]),
      new Map([["ABC1D23", "2026-11-04"]]),
    );
    assert.equal(r.itens[0].status, "vendido");
  });

  it("fora do estoque, venda antiga continua VENDIDO", () => {
    const r = classificarConferencia([entrada("ABC1D23")], new Map([["ABC1D23", VENDA]]), new Set<string>());
    assert.equal(r.itens[0].status, "vendido");
  });
});

describe("montarPreviewPuro — reconciliação com reentrada", () => {
  const subido: SubidoRef[] = [
    { id: 1, placa_norm: "AAA1A11", modelo: "ONIX" },
    { id: 2, placa_norm: "BBB2B22", modelo: "HB20" },
  ];
  const base: PreviewInputs = {
    registros: [],
    avisos: [],
    chassiPorPlaca: new Map(),
    repasseAtivoPorPlaca: new Map(),
    subidoUniverso: subido,
    vendaPorPlaca: new Map([
      ["AAA1A11", { data_vendido: "2026-07-20", valor_vendido: 88000 }],
      ["BBB2B22", { data_vendido: "2026-12-10", valor_vendido: 70000 }],
    ]),
  };

  it("venda anterior à entrada atual no estoque → 'marcado' (não vendido), sem data/valor", () => {
    const p = montarPreviewPuro({ ...base, entradaEstoquePorPlaca: new Map([["AAA1A11", "2026-12-16"]]) });
    const r = p.reconciliacao.find((x) => x.repasse_id === 1);
    assert.ok(r);
    assert.equal(r.novo_status, "marcado");
    assert.equal(r.data_vendido, null);
    assert.equal(r.valor_vendido, null);
  });

  it("venda posterior à entrada atual → 'vendido'", () => {
    const p = montarPreviewPuro({ ...base, entradaEstoquePorPlaca: new Map([["BBB2B22", "2026-12-01"]]) });
    assert.equal(p.reconciliacao.find((x) => x.repasse_id === 2)?.novo_status, "vendido");
  });

  it("sem o mapa de entradas (ou carro fora do estoque) → comportamento antigo: 'vendido'", () => {
    const p = montarPreviewPuro(base);
    assert.deepEqual(p.reconciliacao.map((x) => x.novo_status), ["vendido", "vendido"]);
  });
});
