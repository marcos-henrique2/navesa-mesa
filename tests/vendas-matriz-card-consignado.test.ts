/**
 * Card "Consignado" no bloco de compradores do painel Vendas (18/12/2026, pedido do Marcos):
 * PF e PJ contam só as não consignadas; Consignado conta todas as consignadas, com a margem
 * delas como venda normal. Nenhum agregado de margem do painel muda.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { filtrarVendas, FILTROS_VAZIOS } from "@/lib/export/vendas-matriz/filtrar-vendas";
import {
  filtroCardComprador,
  metricasDe,
  resumirCompradoresPainel,
  resumirPeriodo,
  semConsignadas,
} from "@/lib/export/vendas-matriz/resumir-painel";
import { calcularDerivadosLinha, type LinhaVendaMatriz } from "@/lib/export/vendas-matriz/tipos";
import { linhaVendaMatriz } from "./_mocks";

const COD = 2;
const dia = (d: number) => new Date(`2026-10-${String(d).padStart(2, "0")}T12:00:00-03:00`);

const PF1 = linhaVendaMatriz({ chassi: "PF1", clienteTipo: "PF", dataVenda: dia(2) });
const PF2 = linhaVendaMatriz({ chassi: "PF2", clienteTipo: "PF", dataVenda: dia(3), lojaOrigemCodEmpresa: 6 });
const PJ1 = linhaVendaMatriz({ chassi: "PJ1", clienteTipo: "PJ", dataVenda: dia(4) });
const C_PF = linhaVendaMatriz({ chassi: "CPF", clienteTipo: "PF", consignado: true, nfEntrada: 20000, dataVenda: dia(5) });
const C_PJ = linhaVendaMatriz({ chassi: "CPJ", clienteTipo: "PJ", consignado: true, nfEntrada: 150000, dataVenda: dia(6), lojaOrigemCodEmpresa: 6 });
const MES: LinhaVendaMatriz[] = [PF1, PF2, PJ1, C_PF, C_PJ];

const margem = (ls: LinhaVendaMatriz[]) => ls.reduce((s, l) => s + (calcularDerivadosLinha(l).margemLiquida ?? 0), 0);

describe("cards de comprador do painel: PF, PJ e Consignado", () => {
  const cp = resumirCompradoresPainel(MES, COD);

  it("PF + PJ + Consignado = total do mês (sem Auto Avaliar nem não informado)", () => {
    assert.equal(cp.pf.metricas.qtd + cp.pj.metricas.qtd + cp.consignado.metricas.qtd, MES.length);
    assert.deepEqual([cp.pf.metricas.qtd, cp.pj.metricas.qtd, cp.consignado.metricas.qtd], [2, 1, 2]);
  });

  it("PF e PJ não têm consignada", () => {
    assert.equal(cp.pf.metricas.qtdConsignadas, 0);
    assert.equal(cp.pj.metricas.qtdConsignadas, 0);
  });

  it("PF/PJ: só a quantidade muda; margem, receita e % idênticas às de antes (já eram sem consignada)", () => {
    const r = resumirPeriodo(MES, COD);
    for (const k of ["pf", "pj"] as const) {
      const antes = r[k].metricas;
      const depois = cp[k].metricas;
      assert.equal(depois.margem, antes.margem);
      assert.equal(depois.receita, antes.receita);
      assert.equal(depois.margemPct, antes.margemPct);
      assert.equal(depois.qtd, antes.qtd - antes.qtdConsignadas);
    }
  });

  it("margem do card Consignado = só as consignadas, como venda normal (positiva + negativa)", () => {
    const m = cp.consignado.metricas;
    assert.equal(m.qtdConsignadas, 2);
    assert.equal(m.qtdComMargem, 2);
    assert.equal(m.margem, margem([C_PF, C_PJ]));
    assert.equal(m.receita, (C_PF.valorVenda ?? 0) + (C_PJ.valorVenda ?? 0));
    assert.ok(m.margemPct != null && Math.abs(m.margemPct - margem([C_PF, C_PJ]) / m.receita) < 1e-12);
    assert.equal(cp.consignado.origem.proprio.margem, margem([C_PF]));
    assert.equal(cp.consignado.origem.outras.margem, margem([C_PJ]));
  });

  it("sem consignada no mês: card zerado, margem null", () => {
    const vazio = resumirCompradoresPainel([PF1, PJ1], COD).consignado.metricas;
    assert.equal(vazio.qtd, 0);
    assert.equal(vazio.margem, null);
  });
});

describe("links Ver vendas dos cards batem com o número do card", () => {
  const cp = resumirCompradoresPainel(MES, COD);
  const ver = (f: ReturnType<typeof filtroCardComprador>) => filtrarVendas(MES, { ...FILTROS_VAZIOS, ...f }, COD);

  it("filtros", () => {
    assert.deepEqual(filtroCardComprador("pf"), { comprador: ["pf"], consig: "sem" });
    assert.deepEqual(filtroCardComprador("pj", "outras"), { comprador: ["pj"], consig: "sem", origem: "outras" });
    assert.deepEqual(filtroCardComprador("consignado"), { consig: "so" });
    assert.deepEqual(filtroCardComprador("consignado", "proprio"), { consig: "so", origem: "proprio" });
  });

  it("quantidade filtrada = quantidade do card, no total e por origem", () => {
    for (const card of ["pf", "pj", "consignado"] as const) {
      assert.equal(ver(filtroCardComprador(card)).length, cp[card].metricas.qtd, card);
      for (const o of ["proprio", "outras", "naoIdentificada"] as const) {
        assert.equal(ver(filtroCardComprador(card, o)).length, cp[card].origem[o].qtd, `${card}/${o}`);
      }
    }
  });
});

describe("agregados de margem do painel inalterados", () => {
  it("total, origem, PF/PJ, Auto Avaliar e não informado seguem sem consignada", () => {
    const r = resumirPeriodo(MES, COD);
    const semConsig = MES.filter((l) => !l.consignado);
    assert.equal(r.total.margem, margem(semConsig));
    assert.deepEqual(r.total, metricasDe(MES));
    assert.equal(r.origem.proprio.margem, margem([PF1, PJ1]));
    assert.equal(r.pf.metricas.qtd, 3); // recorte antigo (reconciliação de margem) não mudou
    assert.equal(r.pf.metricas.margem, margem([PF1, PF2]));
    assert.equal(r.pj.metricas.margem, margem([PJ1]));
  });
});

describe("cards compactos Auto Avaliar / Não informado sem consignadas", () => {
  const AA = (chassi: string, consignado: boolean) =>
    linhaVendaMatriz({ chassi, clienteTipo: "PJ", vendedorNome: "MOZAINEL", consignado, dataVenda: dia(7) });
  const NI = (chassi: string, consignado: boolean) => linhaVendaMatriz({ chassi, clienteTipo: null, consignado, dataVenda: dia(8) });
  const LINHAS = [...MES, AA("AA1", false), AA("AA2", true), NI("NI1", false), NI("NI2", true)];
  const r = resumirPeriodo(LINHAS, COD);
  const ver = (f: ReturnType<typeof filtroCardComprador>) => filtrarVendas(LINHAS, { ...FILTROS_VAZIOS, ...f }, COD);

  it("quantidade = qtd − consignadas; margem igual; filtro do Ver bate com o card", () => {
    for (const k of ["autoAvaliar", "naoInformado"] as const) {
      const m = semConsignadas(r[k]);
      assert.equal(m.qtd, 1, k);
      assert.equal(m.qtdConsignadas, 0);
      assert.equal(m.margem, r[k].margem);
      assert.deepEqual(filtroCardComprador(k), { comprador: [k], consig: "sem" });
      assert.equal(ver(filtroCardComprador(k)).length, m.qtd, k);
    }
  });

  it("linha do total fecha: PF + PJ + Consignado + AA + NI (sem consignadas) = total", () => {
    const cp = r.compradoresPainel;
    const soma =
      cp.pf.metricas.qtd + cp.pj.metricas.qtd + cp.consignado.metricas.qtd + semConsignadas(r.autoAvaliar).qtd + semConsignadas(r.naoInformado).qtd;
    assert.equal(soma, r.total.qtd);
    assert.equal(cp.consignado.metricas.qtd, 4);
  });
});
