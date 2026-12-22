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
  montarLinhasRelatorioVendas,
  montarMetaVendas,
  montarRelatorioVendas,
  periodoPadrao,
  periodoValido,
  reconciliarOrdemVendas,
  type LinhaRelatorioVendas,
} from "@/lib/export/relatorio/vendas";
import { gerarRelatorioVendas, nomeArquivoVendas } from "@/lib/export/relatorio/vendas-xlsx";
import type { BaseVendasMatriz } from "@/lib/export/vendas-matriz/coletar-dados";
import { derivadosVenda, totaisFiltro } from "@/lib/export/vendas-matriz/filtrar-vendas";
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
    assert.equal(periodoValido("2026-12-10", "2026-12-01"), false);
    assert.equal(periodoValido("", "2026-12-01"), false);
    assert.equal(periodoValido("2026-12-01", "2026-12-01"), true);
    assert.deepEqual(filtrarVendasPeriodo([venda({ data_venda: new Date("2026-12-05T12:00:00-03:00") })], { ...F, de: "2026-12-10", ate: "2026-12-01" }), []);
  });

  it("usa America/Sao_Paulo (não offset fixo): venda 23:30 em horário de verão (2018) fica no próprio dia", () => {
    const verao = venda({ placa: "V", data_venda: new Date("2018-01-15T23:30:00-02:00") });
    assert.deepEqual(filtrarVendasPeriodo([verao], { ...F, de: "2018-01-15", ate: "2018-01-15" }).map((v) => v.placa), ["V"]);
    assert.deepEqual(filtrarVendasPeriodo([verao], { ...F, de: "2018-01-16", ate: "2018-01-16" }), []);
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
    assert.deepEqual(val("data_venda"), new Date(Date.UTC(2026, 11, 18))); // dia de Brasília, data real no Excel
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
    assert.deepEqual(reconciliarOrdemVendas(["modelo", "placa", "km"], ["placa"]), ["modelo", "placa"]); // fixas nunca saem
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

  it("Placa e Modelo sempre entram (na frente, se faltarem); rótulo nunca por cima de total", () => {
    const def = construirDefVendas({ colunas: ["valor_venda", "margem"], nomeLoja: "Matriz", de: F.de, ate: F.ate });
    assert.deepEqual(def.colunas.map((c) => (c.tipo === "catalogo" ? c.key : "")), ["placa", "modelo", "valor_venda", "margem"]);
    const m = montarRelatorioVendas(def, linhas);
    assert.equal(m.totais!.rotuloColIndex, 0);
    assert.equal(m.totais!.celulas[2], 200000);
    // def montado à mão, sem Placa/Modelo: o montador inclui as duas
    const cru = { ...def, colunas: [{ tipo: "catalogo" as const, key: "valor_venda" }] };
    const m2 = montarRelatorioVendas(cru, linhas);
    assert.deepEqual(m2.colunas.map((c) => c.key), ["placa", "modelo", "valor_venda"]);
    assert.equal(m2.totais!.celulas[2], 200000);
    assert.deepEqual(reconciliarOrdemVendas([], ["valor_venda"]), ["placa", "modelo", "valor_venda"]);
  });

  it("def ignora key desconhecida/duplicada e respeita a ordem dada", () => {
    const def = construirDefVendas({ colunas: ["modelo", "renavam", "placa", "modelo"], nomeLoja: "Matriz", de: F.de, ate: F.ate });
    assert.deepEqual(def.colunas, [{ tipo: "catalogo", key: "modelo" }, { tipo: "catalogo", key: "placa" }]);
    assert.equal(def.fonte, "vendas");
    assert.equal(def.nome, "Vendas — Matriz");
  });

  it("meta e nome do arquivo", () => {
    const def = construirDefVendas({ colunas: ["placa"], nomeLoja: "NAVESA FORD AEROPORTO", de: F.de, ate: F.ate });
    const meta = montarMetaVendas(def, 7, 0, "2026-12-22");
    assert.equal(meta.titulo, "Vendas — NAVESA FORD AEROPORTO");
    assert.equal(meta.linhaMeta, "Período: 20/11/2026 a 18/12/2026   |   Data: 22/12/2026   |   Total de veículos: 7");
    assert.equal(
      montarMetaVendas(def, 7, 2, "2026-12-22").linhaMeta,
      "Período: 20/11/2026 a 18/12/2026   |   Data: 22/12/2026   |   Total de veículos: 7   |   Consignados: 2 (fora dos totais)",
    );
    assert.equal(nomeArquivoVendas("NAVESA FORD AEROPORTO", F.de, F.ate), "vendas-navesa-ford-aeroporto-2026-11-20-a-2026-12-18.xlsx");
    assert.equal(nomeArquivoVendas("Todas as lojas", F.de, F.ate), "vendas-todas-as-lojas-2026-11-20-a-2026-12-18.xlsx");
  });

  it("XLSX no modelo do Estoque: título, meta, cabeçalho, dados, totais", async () => {
    const def = construirDefVendas({ colunas: ["data_venda", "placa", "modelo", "valor_venda"], nomeLoja: "Matriz", de: F.de, ate: F.ate });
    const blob = await gerarRelatorioVendas(def, linhas);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await blob.arrayBuffer());
    const ws = wb.getWorksheet("Vendas")!;
    assert.equal(ws.getCell("A1").value, "Vendas — Matriz");
    assert.match(String(ws.getCell("A2").value), /^Período: 20\/11\/2026 a 18\/12\/2026 {3}\| {3}Data: .* {3}\| {3}Total de veículos: 2$/);
    assert.deepEqual([1, 2, 3, 4].map((c) => ws.getRow(3).getCell(c).value), ["Data da venda", "Placa", "Modelo", "Valor de venda"]);
    assert.deepEqual(ws.getCell("A4").value, new Date(Date.UTC(2026, 11, 1)));
    assert.equal(ws.getCell("A4").numFmt, "dd/mm/yyyy");
    assert.equal(ws.getCell("B4").value, "A1");
    assert.equal(ws.getCell("A6").value, "TOTAIS");
    assert.equal(ws.getCell("D6").value, 200000);
  });
});

describe("TOTAIS/MÉDIA = rodapé do painel (sem consignadas, % por razão das somas)", () => {
  const d = (dia: number) => new Date(`2026-12-${String(dia).padStart(2, "0")}T10:00:00-03:00`);
  const vs = [
    venda({ placa: "A", chassi: "CHA0001", data_venda: d(1), valor_venda: 100000, total_nota_fabrica: 80000, km: 10000, dias_estoque: 10 }),
    venda({ placa: "B", chassi: "CHB0002", data_venda: d(2), valor_venda: 300000, total_nota_fabrica: 290000, km: 50000, dias_estoque: 40 }),
    venda({ placa: "C", chassi: "CHC0003", data_venda: d(3), valor_venda: 50000, total_nota_fabrica: 60000, km: 90000, dias_estoque: 90, consignado: true }),
  ];
  const b: BaseVendasMatriz = {
    ...base(vs),
    fipePorChassi: new Map([
      ["CHA0001", { precoFipe: 90000, confirmado: true }],
      ["CHB0002", { precoFipe: 330000, confirmado: true }],
      ["CHC0003", { precoFipe: 40000, confirmado: true }],
    ]),
  };
  const linhas = montarLinhasRelatorioVendas(b, F, nomeLoja);
  const todas = ["placa", "modelo", "valor_venda", "custo_entrada", "margem", "km", "dias_estoque", "pct_fipe", "margem_pct"];
  const def = construirDefVendas({ colunas: todas, nomeLoja: "Matriz", de: F.de, ate: F.ate });
  const m = montarRelatorioVendas(def, linhas);
  const col = (k: string) => todas.indexOf(k);
  const t = totaisFiltro(linhas);

  it("linhas de dados incluem a consignada; agregados não", () => {
    assert.equal(m.linhas.length, 3);
    assert.equal(m.totais!.rotulo, "TOTAIS (sem consignadas)");
    assert.equal(m.media!.rotulo, "MÉDIA (sem consignadas)");
    assert.equal(m.totais!.celulas[col("placa")], null); // rótulo vai na 1ª coluna de texto
    assert.equal(m.totais!.rotuloColIndex, 0);
  });

  it("somas e médias batem com totaisFiltro do painel", () => {
    assert.equal(m.totais!.celulas[col("valor_venda")], t.venda);
    assert.equal(m.totais!.celulas[col("valor_venda")], 400000);
    assert.equal(m.totais!.celulas[col("margem")], t.margem);
    assert.equal(m.totais!.celulas[col("custo_entrada")], 80000 + 290000);
    assert.equal(m.media!.celulas[col("km")], t.kmMedio);
    assert.equal(m.media!.celulas[col("dias_estoque")], t.diasMedio);
  });

  it("% FIPE e % Margem = razão das somas (não média das %)", () => {
    assert.equal(m.media!.celulas[col("pct_fipe")], t.pctFipe! * 100);
    assert.equal(m.media!.celulas[col("pct_fipe")], (400000 / 420000) * 100);
    assert.equal(m.media!.celulas[col("margem_pct")], t.pctMargem! * 100);
    const mediaSimples = ((100000 / 90000) * 100 + (300000 / 330000) * 100) / 2;
    assert.notEqual(m.media!.celulas[col("pct_fipe")], mediaSimples);
  });

  it("sem consignadas no arquivo: rótulos simples", () => {
    const m2 = montarRelatorioVendas(def, linhas.filter((l) => !l.consignado));
    assert.equal(m2.totais!.rotulo, "TOTAIS");
    assert.equal(m2.media!.rotulo, "MÉDIA");
    assert.equal(m2.totais!.celulas[col("valor_venda")], 400000);
  });

  it("sem valor nas não consignadas: venda/margem em branco, nunca R$ 0", () => {
    const semValor = linhas.map((l) => (l.consignado ? l : { ...l, valorVenda: null, nfEntrada: null }));
    const m4 = montarRelatorioVendas(def, semValor);
    assert.equal(m4.totais?.celulas[col("valor_venda")] ?? null, null);
    assert.equal(m4.totais?.celulas[col("margem")] ?? null, null);
    assert.equal(m4.totais?.celulas[col("custo_entrada")] ?? null, null);
  });

  it("só consignadas: sem linhas de agregação", () => {
    const m3 = montarRelatorioVendas(def, linhas.filter((l) => l.consignado));
    assert.equal(m3.totais, null);
    assert.equal(m3.media, null);
  });
});
