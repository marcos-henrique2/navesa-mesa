process.env.TZ = "America/Sao_Paulo";

/**
 * relatorio_estoque: planilha de estoque no modelo do "Relatório customizado" do site.
 * Filtro pátio × loja, colunas em branco, headers/formatos no XLSX e igualdade célula a célula
 * com o gerador do site.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { calcularCustoReal } from "@/lib/export/custo-real";
import { construirDefEstoque, gerarRelatorioEstoque } from "@/lib/export/relatorio/estoque";
import { TOOLS } from "@cerebro/tools";
import { PERFIS } from "@cerebro/perfis";
import {
  ENTRADA_RELATORIO_ESTOQUE,
  gerarXlsxRelatorioEstoque,
  montarRelatorioEstoque,
  type RelatorioEstoqueMontado,
} from "@cerebro/tools/relatorio-estoque";
import { RepoArquivos } from "@cerebro/web/arquivos";
import type { InfoArquivo } from "@cerebro/contrato";
import type { ContextoTool } from "@cerebro/tools/comum";
import { z } from "zod";
import { contexto, snapshotPadrao, tabelasPadrao, veiculoRow, type Tabelas } from "./fixtures";

type Obj = Record<string, unknown>;
const ARGS = z.object(ENTRADA_RELATORIO_ESTOQUE).strict();

/** Tabelas padrão + Valoriza em centavos e um pátio que CONTÉM "AEROPORTO" mas não é ele. */
function tabelas(): Tabelas {
  const t = tabelasPadrao();
  t.veiculos[0].valoriza = 1234.56;
  t.veiculos[1].valoriza = 7000.01;
  t.veiculos.push(
    veiculoRow({ placa: "ACS0A01", patio: "AEROPORTO/ACESSORIO", valoriza: 99.99 }),
    veiculoRow({ placa: "GWM0A01", cod_empresa: 5, marca: "GWM", modelo: "TANK 300", patio: " AEROPORTO ", valoriza: 500.5 }),
    veiculoRow({ placa: "VAR0A01", cod_empresa: 2, patio: "Aeroporto" }), // grafia variante do mesmo pátio
  );
  return t;
}

const PEDIDO_MARCOS = {
  colunas: ["placa", "modelo", "ano", "dias_patio", "custo_real", "valoriza"],
  colunas_em_branco: ["Preço para venda"],
};

async function ctxPadrao(over: Partial<ContextoTool> = {}) {
  return contexto(await snapshotPadrao(tabelas()), over);
}

function montar(args: Obj, ctx: ContextoTool): RelatorioEstoqueMontado {
  const m = montarRelatorioEstoque(ARGS.parse(args), ctx);
  assert.ok(!("ok" in m), JSON.stringify(m));
  return m;
}

async function abrir(buf: Buffer): Promise<ExcelJS.Worksheet> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as Parameters<typeof wb.xlsx.load>[0]);
  return wb.worksheets[0];
}

// ───── Filtro pátio × loja ─────

test("relatorio_estoque: pátio filtra pelo campo patio (exato, sem caixa/acento); loja filtra por cod_empresa", async () => {
  const ctx = await ctxPadrao();
  const todos = ctx.snapshot.datasets.veiculos;

  const porPatio = montar({ ...PEDIDO_MARCOS, patio: "aeroporto" }, ctx);
  const esperadoPatio = todos.filter((v) => v.patio.trim().toUpperCase() === "AEROPORTO");
  assert.equal(porPatio.patio, "AEROPORTO");
  assert.equal(porPatio.patio_resolvido_por, "exato");
  assert.ok(porPatio.veiculos.some((v) => v.placa === "VAR0A01"), "grafia variante do mesmo pátio entra");
  assert.equal(porPatio.loja, null);
  assert.deepEqual(porPatio.veiculos.map((v) => v.chassi), esperadoPatio.map((v) => v.chassi));
  assert.ok(porPatio.veiculos.some((v) => v.cod_empresa !== 2), "pátio pega carros de outras lojas");
  assert.ok(!porPatio.veiculos.some((v) => v.placa === "ACS0A01"), "AEROPORTO/ACESSORIO é outro pátio");
  assert.ok(porPatio.veiculos.some((v) => v.placa === "GWM0A01"), "trim igual ao da tela");

  const porLoja = montar({ ...PEDIDO_MARCOS, loja: 2 }, ctx);
  const esperadoLoja = todos.filter((v) => v.cod_empresa === 2);
  assert.deepEqual(porLoja.veiculos.map((v) => v.chassi), esperadoLoja.map((v) => v.chassi));
  assert.ok(porLoja.veiculos.some((v) => v.patio !== "AEROPORTO"), "loja pega carro de qualquer pátio");
  assert.notEqual(porLoja.veiculos.length, porPatio.veiculos.length);

  const ambos = montar({ ...PEDIDO_MARCOS, loja: 2, patio: "AEROPORTO" }, ctx);
  assert.deepEqual(ambos.veiculos.map((v) => v.chassi), esperadoLoja.filter((v) => v.patio.toUpperCase() === "AEROPORTO").map((v) => v.chassi));

  // Outro critério, para a resposta avisar
  assert.equal(porPatio.outro_criterio?.criterio, "loja");
  const lojas = (porPatio.outro_criterio as { lojas: { cod_empresa: number; total: number }[] }).lojas;
  assert.equal(lojas.find((l) => l.cod_empresa === 2)?.total, esperadoLoja.length);
  const porNomeLoja = montar({ ...PEDIDO_MARCOS, loja: "navesa ford aeroporto" }, ctx);
  assert.equal(porNomeLoja.loja?.cod_empresa, 2);
  assert.equal(porNomeLoja.outro_criterio?.criterio, "patio");
});

test("relatorio_estoque: loja pelo CÓDIGO (o erro do incidente) também avisa quantos daria pelo pátio", async () => {
  const ctx = await ctxPadrao();
  const m = montar({ ...PEDIDO_MARCOS, loja: 2 }, ctx);
  assert.equal(m.outro_criterio?.criterio, "patio");
  const patios = (m.outro_criterio as { patios: { patio: string; total: number }[] }).patios;
  const esperado = ctx.snapshot.datasets.veiculos.filter((v) => v.patio.trim().toUpperCase() === "AEROPORTO").length;
  assert.deepEqual(patios, [{ patio: "AEROPORTO", total: esperado }]);
  assert.notEqual(esperado, m.veiculos.length);
  // Nome completo da loja dá o mesmo aviso
  const porNome = montar({ ...PEDIDO_MARCOS, loja: "NAVESA FORD AEROPORTO" }, ctx);
  assert.deepEqual((porNome.outro_criterio as { patios: unknown }).patios, patios);
});

test("relatorio_estoque: match parcial único de pátio é marcado como parcial", async () => {
  const ctx = await ctxPadrao();
  const m = montar({ ...PEDIDO_MARCOS, patio: "central" }, ctx);
  assert.equal(m.patio, "OFICINA CENTRAL");
  assert.equal(m.patio_resolvido_por, "parcial");
});

test("relatorio_estoque: preparação entra por padrão (tela em \"Tudo\"); status replica o seletor da tela", async () => {
  const ctx = await ctxPadrao();
  const loja2 = ctx.snapshot.datasets.veiculos.filter((v) => v.cod_empresa === 2);
  const prep = loja2.filter((v) => v.patio === "PREPARAÇÃO");
  assert.ok(prep.length > 0);
  assert.equal(montar({ ...PEDIDO_MARCOS, loja: 2 }, ctx).veiculos.length, loja2.length);
  assert.equal(montar({ ...PEDIDO_MARCOS, loja: 2, status: "estoque_real" }, ctx).veiculos.length, loja2.length - prep.length);
  assert.deepEqual(montar({ ...PEDIDO_MARCOS, loja: 2, status: "preparacao" }, ctx).veiculos.map((v) => v.chassi), prep.map((v) => v.chassi));
});

test("relatorio_estoque: pátio inexistente/ambíguo devolve as candidatas", async () => {
  const ctx = await ctxPadrao();
  const nada = montarRelatorioEstoque(ARGS.parse({ ...PEDIDO_MARCOS, patio: "MARTE" }), ctx) as Obj;
  assert.equal(nada.erro, "patio_nao_encontrado");
  assert.ok((nada.candidatas as { patio: string }[]).some((c) => c.patio === "AEROPORTO"));
  const amb = montarRelatorioEstoque(ARGS.parse({ ...PEDIDO_MARCOS, patio: "PORTO" }), ctx) as Obj;
  assert.equal(amb.erro, "patio_ambiguo");
  assert.throws(() => ARGS.parse({ colunas: ["placa", "nao_existe"] }));
  assert.throws(() => ARGS.parse({ colunas: [] }));
});

// ───── XLSX: layout do site ─────

test("relatorio_estoque: XLSX com título, meta \"Pátio\", headers amigáveis, R$, km, coluna em branco amarela e autofiltro", async () => {
  const ctx = await ctxPadrao();
  const m = montar({ colunas: [...PEDIDO_MARCOS.colunas, "km"], colunas_em_branco: ["Preço para venda"], patio: "AEROPORTO" }, ctx);
  const ws = await abrir(await gerarXlsxRelatorioEstoque(m));
  const n = m.veiculos.length;

  assert.equal(ws.name, "Estoque");
  assert.equal(ws.getCell(1, 1).value, "NAVESA — RELATÓRIO DE ESTOQUE CUSTOMIZADO");
  const meta = String(ws.getCell(2, 1).value);
  assert.match(meta, /^Data: \d{2}\/\d{2}\/\d{4} {3}\| {3}Pátio: AEROPORTO {3}\| {3}Total de veículos: \d+$/);
  assert.ok(meta.endsWith(`Total de veículos: ${n}`));
  assert.ok(!meta.includes("Loja:"), "pátio substitui o Loja: TODAS");

  const headers = Array.from({ length: 8 }, (_, i) => ws.getCell(3, i + 1).value);
  assert.deepEqual(headers, [
    "Placa", "Modelo", "Ano/Modelo", "Dias parado", "Custo Real (Entrada − Valoriza)", "Valoriza (ganhos indiretos)", "KM", "Preço para venda",
  ]);

  for (let i = 0; i < n; i++) {
    const r = 4 + i, v = m.veiculos[i];
    assert.equal(ws.getCell(r, 1).value, v.placa);
    assert.equal(ws.getCell(r, 3).value, v.ano_fabricacao === v.ano_modelo ? String(v.ano_modelo) : `${v.ano_fabricacao}/${v.ano_modelo}`);
    assert.equal(ws.getCell(r, 4).value, v.dias_patio ?? "—");
    assert.equal(ws.getCell(r, 5).value, calcularCustoReal(v.valor_aquisicao, v.valoriza));
    assert.equal(ws.getCell(r, 5).numFmt, '"R$ "#,##0');
    assert.equal(ws.getCell(r, 6).value, v.valoriza);
    assert.equal(ws.getCell(r, 6).numFmt, '"R$ "#,##0');
    assert.equal(ws.getCell(r, 7).numFmt, '#,##0" km"');
    const branco = ws.getCell(r, 8);
    assert.equal(branco.value, null, "coluna editável vazia");
    assert.equal((branco.fill as ExcelJS.FillPattern).fgColor?.argb, "FFFFFBEB", "amarelo claro");
  }
  // Valoriza em centavos chega crua na célula (arredonda só no numFmt)
  const linhaValoriza = m.veiculos.findIndex((v) => v.valoriza === 1234.56);
  assert.equal(ws.getCell(4 + linhaValoriza, 5).value, 150000 - 1234.56);

  assert.equal(ws.getCell(4 + n, 1).value, "TOTAIS");
  const somaCustoReal = m.veiculos.reduce((a, v) => a + (calcularCustoReal(v.valor_aquisicao, v.valoriza) ?? 0), 0);
  assert.equal(Math.round(Number(ws.getCell(4 + n, 5).value) * 100), Math.round(somaCustoReal * 100));
  assert.equal(ws.getCell(5 + n, 1).value, "MÉDIA");
  assert.equal(ws.autoFilter, "A3:H3");
  assert.equal(ws.views[0].state, "frozen");
});

test("relatorio_estoque: XLSX idêntico, célula a célula, ao gerado pelo site com a mesma seleção", async () => {
  const ctx = await ctxPadrao();
  const m = montar({ colunas: ["placa", "marca", "modelo", "ano", "km", "dias_patio", "valor_aquisicao", "preco_venda", "margem", "loja", "fipe"], loja: 2 }, ctx);
  const nosso = await abrir(await gerarXlsxRelatorioEstoque(m));
  // O que o modal do site faz: construirDefEstoque + gerarRelatorioEstoque com os veículos filtrados.
  const def = construirDefEstoque({
    colunas: ["placa", "marca", "modelo", "ano", "km", "dias_patio", "valor_aquisicao", "preco_venda", "margem", "loja", "fipe"],
    ordem: ["placa", "marca", "modelo", "ano", "km", "dias_patio", "valor_aquisicao", "preco_venda", "margem", "loja", "fipe"].map((k) => `col:${k}`),
    filtroLoja: String(m.veiculos[0].empresa_nome ?? "Loja 2"),
  });
  const site = await abrir(Buffer.from(await (await gerarRelatorioEstoque(def, m.veiculos)).arrayBuffer()));
  assert.equal(nosso.rowCount, site.rowCount);
  assert.equal(nosso.columnCount, site.columnCount);
  for (let r = 1; r <= site.rowCount; r++) {
    for (let c = 1; c <= site.columnCount; c++) {
      const a = nosso.getCell(r, c), b = site.getCell(r, c);
      assert.deepEqual([a.value, a.numFmt, a.fill, a.font, a.border], [b.value, b.numFmt, b.fill, b.font, b.border], `célula ${r},${c}`);
    }
  }
  for (let c = 1; c <= site.columnCount; c++) assert.equal(nosso.getColumn(c).width, site.getColumn(c).width);
  assert.match(String(nosso.getCell(2, 1).value), /Loja: .+ {3}\| {3}Total de veículos/);
  // FIPE só com plausibilidade verificada (critério da tela)
  const comFipe = m.veiculos.filter((v) => v.fipe != null).length;
  assert.ok(comFipe > 0 && comFipe < m.veiculos.length);
});

test("construirDefEstoque: sem pátio, linha de meta do site inalterada (Loja: TODAS / Loja: X)", async () => {
  const ctx = await ctxPadrao();
  const vs = ctx.snapshot.datasets.veiculos.slice(0, 2);
  const meta = async (o: Parameters<typeof construirDefEstoque>[0]) =>
    String((await abrir(Buffer.from(await (await gerarRelatorioEstoque(construirDefEstoque(o), vs)).arrayBuffer()))).getCell(2, 1).value);
  assert.match(await meta({ colunas: ["placa"] }), /^Data: .+ {3}\| {3}Loja: TODAS {3}\| {3}Total de veículos: 2$/);
  assert.match(await meta({ colunas: ["placa"], filtroLoja: "TODAS" }), /\| {3}Loja: TODAS {3}\|/);
  assert.match(await meta({ colunas: ["placa"], filtroLoja: "NAVESA FORD AEROPORTO" }), /\| {3}Loja: NAVESA FORD AEROPORTO {3}\|/);
  assert.match(await meta({ colunas: ["placa"], filtroLoja: "X", filtroPatio: "AEROPORTO" }), /\| {3}Loja: X {3}\| {3}Pátio: AEROPORTO {3}\|/);
  assert.deepEqual(construirDefEstoque({ colunas: ["placa"], filtroLoja: "TODAS" }).filtros, { loja: "TODAS" });
});

// ───── Tool ─────

test("relatorio_estoque (tool): grava no servidor, avisa a UI, devolve filtro usado, total, totais e outro critério", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cerebro-rel-"));
  try {
    const repo = new RepoArquivos(dir);
    const avisados: InfoArquivo[] = [];
    const ctx = await ctxPadrao({ servicos: { salvarArquivo: (a) => repo.salvar(a), aoGerarArquivo: (a) => avisados.push(a) } });
    const r = await TOOLS.relatorio_estoque.executar({ ...PEDIDO_MARCOS, patio: "AEROPORTO" }, ctx) as Obj;
    assert.equal(r.ok, true);
    assert.equal(avisados.length, 1);
    assert.match(avisados[0].nome, /^relatorio-estoque-patio-aeroporto-\d{8}-\d{4}\.xlsx$/);
    assert.deepEqual((await readdir(dir)).sort(), [`${avisados[0].id}.json`, `${avisados[0].id}.xlsx`].sort());
    assert.ok(!JSON.stringify(r).includes(dir), "não devolve caminho");
    const esperado = ctx.snapshot.datasets.veiculos.filter((v) => v.patio.trim().toUpperCase() === "AEROPORTO");
    assert.equal(r.total_veiculos, esperado.length);
    assert.deepEqual(r.filtros, { criterio: "pátio", loja: null, patio: "AEROPORTO", patio_resolvido_por: "exato", status: "todos" });
    assert.deepEqual(r.colunas, ["Placa", "Modelo", "Ano/Modelo", "Dias parado", "Custo Real (Entrada − Valoriza)", "Valoriza (ganhos indiretos)", "Preço para venda"]);
    const valoriza = esperado.reduce((a, v) => a + (v.valoriza ?? 0), 0);
    assert.equal((r.totais as Obj)["Valoriza (ganhos indiretos)"], Math.round(valoriza * 100) / 100);
    assert.equal((r.outro_criterio as Obj).criterio, "loja");

    const ruim = await TOOLS.relatorio_estoque.executar({ ...PEDIDO_MARCOS, patio: "MARTE" }, ctx) as Obj;
    assert.equal(ruim.erro, "patio_nao_encontrado");
    assert.throws(() => TOOLS.relatorio_estoque.executar({ ...PEDIDO_MARCOS, caminho: "C:\\x" }, ctx));
    const semCanal = await TOOLS.relatorio_estoque.executar(PEDIDO_MARCOS, await ctxPadrao()) as Obj;
    assert.equal(semCanal.erro, "exportacao_indisponivel");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("relatorio_estoque: só na UI da LAN (perfil web do site não gera arquivo)", () => {
  assert.ok(PERFIS["web-lan"].tools.includes("relatorio_estoque"));
  assert.ok(!PERFIS.web.tools.includes("relatorio_estoque"));
});
