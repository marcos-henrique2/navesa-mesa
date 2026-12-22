/**
 * Relatório customizado de VENDAS (fonte "vendas" do motor genérico).
 *
 * Puros: período em Brasília (bordas inclusivas), loja/consignados, catálogo de colunas
 * com as mesmas regras do painel e montagem só com Placa + Modelo.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { montarRelatorio } from "@/lib/export/relatorio/motor";
import {
  CATALOGO_VENDAS,
  COLUNAS_VENDAS,
  COLUNAS_VENDAS_PADRAO,
  construirDefVendas,
  filtrarVendasPeriodo,
  limitesPeriodoBrasilia,
  montarLinhasRelatorioVendas,
  montarMetaVendas,
  periodoPadrao,
  reconciliarOrdemVendas,
  type LinhaRelatorioVendas,
} from "@/lib/export/relatorio/vendas";
import { gerarRelatorioVendas, nomeArquivoVendas } from "@/lib/export/relatorio/vendas-xlsx";
import type { BaseVendasMatriz } from "@/lib/export/vendas-matriz/coletar-dados";
import { derivadosVenda } from "@/lib/export/vendas-matriz/filtrar-vendas";
import { venda } from "./_mocks";

const base = (vendas: ReturnType<typeof venda>[]): BaseVendasMatriz => ({
  todasVendas: vendas,
  custosPorPlaca: new Map(),
  fipePorChassi: new Map(),
  nomePorCodEmpresa: new Map([[2, "NAVESA FORD AEROPORTO"]]),
});
const nomeLoja = (cod: number) => (cod === 2 ? "Matriz" : `Loja ${cod}`);
const F = { de: "2026-11-20", ate: "2026-12-18", codEmpresa: 2, incluirConsignados: true } as const;

describe("período em Brasília (bordas inclusivas)", () => {
  it("venda 23:30 BRT do último dia entra; 00:30 BRT do dia seguinte não", () => {
    const dentro = venda({ placa: "AAA0001", data_venda: new Date("2026-12-18T23:30:00-03:00") });
    const fora = venda({ placa: "AAA0002", data_venda: new Date("2026-12-19T00:30:00-03:00") });
    const r = filtrarVendasPeriodo([dentro, fora], F);
    assert.deepEqual(r.map((v) => v.placa), ["AAA0001"]);
  });

  it("00:00 BRT do primeiro dia entra; 23:59 BRT da véspera não (mesmo sendo 02:59 UTC do dia)", () => {
    const inicio = venda({ placa: "BBB0001", data_venda: new Date("2026-11-20T00:00:00-03:00") });
    const vespera = venda({ placa: "BBB0002", data_venda: new Date("2026-11-19T23:59:00-03:00") });
    assert.deepEqual(filtrarVendasPeriodo([inicio, vespera], F).map((v) => v.placa), ["BBB0001"]);
  });

  it("atravessa meses e um único dia (De = Até) funciona", () => {
    const nov = venda({ placa: "N", data_venda: new Date("2026-11-25T12:00:00-03:00") });
    const dez = venda({ placa: "D", data_venda: new Date("2026-12-05T12:00:00-03:00") });
    assert.equal(filtrarVendasPeriodo([nov, dez], F).length, 2);
    assert.deepEqual(filtrarVendasPeriodo([nov, dez], { ...F, de: "2026-12-05", ate: "2026-12-05" }).map((v) => v.placa), ["D"]);
  });

  it("De depois de Até ou data inválida → nada (sem crash)", () => {
    assert.equal(limitesPeriodoBrasilia("2026-12-10", "2026-12-01"), null);
    assert.equal(limitesPeriodoBrasilia("", "2026-12-01"), null);
    assert.deepEqual(filtrarVendasPeriodo([venda({ data_venda: new Date("2026-12-05T12:00:00-03:00") })], { ...F, de: "2026-12-10", ate: "2026-12-01" }), []);
  });

  it("filtra por loja (cod_empresa) e consignados; null = todas", () => {
    const d = new Date("2026-12-01T10:00:00-03:00");
    const vs = [
      venda({ placa: "M1", cod_empresa: 2, data_venda: d }),
      venda({ placa: "O1", cod_empresa: 31, data_venda: d }),
      venda({ placa: "C1", cod_empresa: 2, data_venda: d, consignado: true }),
    ];
    assert.deepEqual(filtrarVendasPeriodo(vs, F).map((v) => v.placa), ["M1", "C1"]);
    assert.deepEqual(filtrarVendasPeriodo(vs, { ...F, incluirConsignados: false }).map((v) => v.placa), ["M1"]);
    assert.deepEqual(filtrarVendasPeriodo(vs, { ...F, codEmpresa: null }).map((v) => v.placa).sort(), ["C1", "M1", "O1"]);
  });

  it("período padrão = mês aberto (até hoje se o mês está correndo)", () => {
    assert.deepEqual(periodoPadrao(11, 2026, "2026-12-22"), { de: "2026-11-01", ate: "2026-11-30" });
    assert.deepEqual(periodoPadrao(12, 2026, "2026-12-22"), { de: "2026-12-01", ate: "2026-12-22" });
    assert.deepEqual(periodoPadrao(2, 2028, "2028-03-01"), { de: "2028-02-01", ate: "2028-02-29" });
  });
});

describe("catálogo de colunas", () => {
  const v = venda({
    placa: "RVC1A23",
    modelo: "RANGER XLT",
    data_venda: new Date("2026-12-18T23:30:00-03:00"),
    valor_venda: 150000,
    total_nota_fabrica: 120000,
    valoriza: 5000,
    despesas_gerais: 1000,
    custo_floor_plan: 2000,
    comissao_vendedor: 500,
    financiado: true,
    financeira: " BANCO FORD ",
    cliente_tipo: "PJ",
    km: 30000,
    dias_estoque: 45,
    consignado: true,
  });
  const [linha] = montarLinhasRelatorioVendas(base([v]), F, nomeLoja);
  const val = (key: string) => CATALOGO_VENDAS.get(key)!.getValor(linha!);

  it("textos e datas no calendário de Brasília", () => {
    assert.equal(val("data_venda"), "18/12/2026");
    assert.equal(val("placa"), "RVC1A23");
    assert.equal(val("modelo"), "RANGER XLT");
    assert.equal(val("ano"), "22/22");
    assert.equal(val("loja"), "Matriz");
    assert.equal(val("consignado"), "Sim");
    assert.equal(val("financiado"), "Sim");
    assert.equal(val("financeira"), "BANCO FORD");
    assert.equal(val("tipo_cliente"), "PJ");
    assert.equal(val("km"), 30000);
    assert.equal(val("dias_estoque"), 45);
  });

  it("valores com as mesmas regras do painel (derivadosVenda)", () => {
    const d = derivadosVenda(linha!);
    assert.equal(val("valor_venda"), 150000);
    assert.equal(val("custo_entrada"), d.custoReal);
    assert.equal(val("custo_entrada"), 115000);
    assert.equal(val("margem"), d.margemLiquida);
    assert.equal(val("margem"), 150000 - 115000 - 1000 - 2000 - 500);
    assert.equal(val("margem_pct"), (d.pctMargem ?? 0) * 100);
    assert.equal(val("pct_fipe"), null); // sem FIPE confirmada → vazio, nunca 0%
  });

  it("AA (leilão) tem precedência sobre PF/PJ, igual ao painel", () => {
    const [aa] = montarLinhasRelatorioVendas(base([venda({ vendedor_nome: "MOZAINEL CORREA", cliente_tipo: "PJ", data_venda: new Date("2026-12-01T10:00:00-03:00") })]), F, nomeLoja);
    assert.equal(CATALOGO_VENDAS.get("tipo_cliente")!.getValor(aa!), "AA (leilão)");
    assert.equal(CATALOGO_VENDAS.get("vendedor")!.getValor(aa!), "Auto Avaliar (leilão)");
  });

  it("sem RENAVAM nem CPF/CNPJ no catálogo; padrão = Placa e Modelo", () => {
    const keys = COLUNAS_VENDAS.map((c) => c.key);
    assert.ok(!keys.some((k) => /renavam|cpf|cnpj|cliente_codigo/i.test(k)));
    assert.deepEqual([...COLUNAS_VENDAS_PADRAO], ["placa", "modelo"]);
  });

  it("ordem: mantém a salva, tira desmarcadas, novas entram no fim", () => {
    assert.deepEqual(reconciliarOrdemVendas(["modelo", "placa", "xxx"], ["placa", "modelo", "valor_venda"]), ["modelo", "placa", "valor_venda"]);
    assert.deepEqual(reconciliarOrdemVendas(["modelo", "placa"], ["placa"]), ["placa"]);
  });
});

describe("montagem e XLSX", () => {
  const d = new Date("2026-12-05T10:00:00-03:00");
  const linhas: LinhaRelatorioVendas[] = montarLinhasRelatorioVendas(
    base([venda({ placa: "B2", modelo: "KA", data_venda: d }), venda({ placa: "A1", modelo: "RANGER", data_venda: new Date("2026-12-01T10:00:00-03:00") })]),
    F,
    nomeLoja,
  );

  it("só Placa + Modelo: 2 colunas, sem linhas de totais/média", () => {
    const def = construirDefVendas({ colunas: ["placa", "modelo"], nomeLoja: "Matriz", de: F.de, ate: F.ate });
    const m = montarRelatorio(def, linhas, CATALOGO_VENDAS);
    assert.deepEqual(m.colunas.map((c) => c.label), ["Placa", "Modelo"]);
    assert.deepEqual(m.linhas, [["A1", "RANGER"], ["B2", "KA"]]); // data mais antiga primeiro
    assert.equal(m.totais, null);
    assert.equal(m.media, null);
  });

  it("def ignora key desconhecida/duplicada e respeita a ordem dada", () => {
    const def = construirDefVendas({ colunas: ["modelo", "renavam", "placa", "modelo"], nomeLoja: "Matriz", de: F.de, ate: F.ate });
    assert.deepEqual(def.colunas, [{ tipo: "catalogo", key: "modelo" }, { tipo: "catalogo", key: "placa" }]);
    assert.equal(def.fonte, "vendas");
    assert.equal(def.nome, "Vendas — Matriz");
  });

  it("meta e nome do arquivo", () => {
    const def = construirDefVendas({ colunas: ["placa"], nomeLoja: "NAVESA FORD AEROPORTO", de: F.de, ate: F.ate });
    const meta = montarMetaVendas(def, 7, "2026-12-22");
    assert.equal(meta.titulo, "Vendas — NAVESA FORD AEROPORTO");
    assert.equal(meta.linhaMeta, "Período: 20/11/2026 a 18/12/2026   |   Data: 22/12/2026   |   Total de veículos: 7");
    assert.equal(nomeArquivoVendas("NAVESA FORD AEROPORTO", F.de, F.ate), "vendas-navesa-ford-aeroporto-2026-11-20-a-2026-12-18.xlsx");
    assert.equal(nomeArquivoVendas("Todas as lojas", F.de, F.ate), "vendas-todas-as-lojas-2026-11-20-a-2026-12-18.xlsx");
  });

  it("XLSX no modelo do Estoque: título, meta, cabeçalho, dados, totais", async () => {
    const def = construirDefVendas({ colunas: ["placa", "modelo", "valor_venda"], nomeLoja: "Matriz", de: F.de, ate: F.ate });
    const blob = await gerarRelatorioVendas(def, linhas);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await blob.arrayBuffer());
    const ws = wb.getWorksheet("Vendas")!;
    assert.equal(ws.getCell("A1").value, "Vendas — Matriz");
    assert.match(String(ws.getCell("A2").value), /^Período: 20\/11\/2026 a 18\/12\/2026 {3}\| {3}Data: .* {3}\| {3}Total de veículos: 2$/);
    assert.deepEqual([1, 2, 3].map((c) => ws.getRow(3).getCell(c).value), ["Placa", "Modelo", "Valor de venda"]);
    assert.equal(ws.getCell("A4").value, "A1");
    assert.equal(ws.getCell("A6").value, "TOTAIS");
    assert.equal(ws.getCell("C6").value, 200000);
  });
});
