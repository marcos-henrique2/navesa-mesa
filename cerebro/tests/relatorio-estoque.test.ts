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
  SCHEMA_RELATORIO_ESTOQUE,
  casaPorPalavra,
  gerarXlsxRelatorioEstoque,
  montarRelatorioEstoque,
  ordemPadrao,
  snapshotEstoque,
  type RelatorioEstoqueMontado,
} from "@cerebro/tools/relatorio-estoque";
import { RepoArquivos } from "@cerebro/web/arquivos";
import type { InfoArquivo } from "@cerebro/contrato";
import type { ContextoTool } from "@cerebro/tools/comum";
import { z } from "zod";
import { brt, contexto, snapshotPadrao, tabelasPadrao, veiculoRow, type Tabelas } from "./fixtures";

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
    assert.deepEqual(r.filtros, {
      criterio: "pátio", loja: null, patio: "AEROPORTO", patio_resolvido_por: "exato", status: "todos",
      valores_resolvidos: {}, demais: [], ordenacao: null, limite: null,
    });
    assert.equal(r.total_antes_do_limite, esperado.length);
    assert.deepEqual(r.snapshot_estoque, { gerado_em: ctx.snapshot.estoqueGeradoEm, gerado_em_br: "06/11/2026, 06:00" });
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

// ───── Filtros da tela (marca, busca, faixas, ordenação, limite) ─────

/** Estoque com a grafia real das marcas ("Ford Autos", "Ford Caminhao") e campos variados. */
function tabelasFiltros(): Tabelas {
  const t = tabelasPadrao();
  t.veiculos.push(
    veiculoRow({ placa: "FAU0001", marca: "Ford Autos", modelo: "RANGER XLT", patio: "AEROPORTO", dias_patio: 120, km: 80000, ano_fabricacao: 2019, ano_modelo: 2020, preco_venda: 150000.5, combustivel: "FLEX", cor_externa: "PRETO", descricao_situacao: "EM NEGOCIAÇÃO" }),
    veiculoRow({ placa: "FAU0002", marca: "Ford Autos", modelo: "KA SE", patio: "AEROPORTO", dias_patio: 15, km: 20000, ano_fabricacao: 2023, ano_modelo: 2023, preco_venda: 70000 }),
    veiculoRow({ placa: "FAU0003", marca: "Ford Autos", modelo: "TERRITORY", patio: "CIAASA", dias_patio: 200, km: 10000 }),
    veiculoRow({ placa: "FCA0001", marca: "Ford Caminhao", modelo: "CARGO 816", patio: "CAMINHÕES GOIÂNIA", dias_patio: 60 }),
    veiculoRow({ placa: "JEE0001", marca: "Jeep", modelo: "COMPASS", patio: "AEROPORTO", dias_patio: 90, km: 120000, ano_fabricacao: 2014, ano_modelo: 2015 }),
  );
  return t;
}

async function ctxFiltros(over: Partial<ContextoTool> = {}) {
  return contexto(await snapshotPadrao(tabelasFiltros()), over);
}

const placas = (m: RelatorioEstoqueMontado) => m.veiculos.map((v) => v.placa);

test("relatorio_estoque: marca casa por palavra, soma exatos e parciais e devolve os valores resolvidos", async () => {
  const ctx = await ctxFiltros();
  const todos = ctx.snapshot.datasets.veiculos;
  const fordAutos = montar({ ...PEDIDO_MARCOS, marca: "ford autos" }, ctx);
  assert.deepEqual(fordAutos.valores_resolvidos.marca, ["Ford Autos"]);
  assert.deepEqual(placas(fordAutos), ["FAU0001", "FAU0002", "FAU0003"]);
  // Marca SOMA: o exato "FORD" e os parciais "Ford Autos"/"Ford Caminhao".
  const ford = montar({ ...PEDIDO_MARCOS, marca: "Ford" }, ctx);
  assert.deepEqual(ford.valores_resolvidos.marca, ["FORD", "Ford Autos", "Ford Caminhao"]);
  assert.equal(ford.veiculos.length, todos.filter((v) => /^ford/i.test(v.marca ?? "")).length);
  const fo = montar({ ...PEDIDO_MARCOS, marca: "ford a" }, ctx);
  assert.deepEqual(fo.valores_resolvidos.marca, ["Ford Autos"]);
  const cam = montar({ ...PEDIDO_MARCOS, marca: "CAMINHÃO" }, ctx);
  assert.deepEqual(cam.valores_resolvidos.marca, ["Ford Caminhao"], "sem acento");
  assert.equal(montar({ ...PEDIDO_MARCOS, marca: "jeep" }, ctx).veiculos.length, todos.filter((v) => v.marca === "Jeep").length);

  const nada = montarRelatorioEstoque(ARGS.parse({ ...PEDIDO_MARCOS, marca: "Ferrari" }), ctx) as Obj;
  assert.equal(nada.erro, "valor_filtro_nao_encontrado");
  assert.equal(nada.filtro, "marca");
  assert.ok((nada.candidatas as { valor: string }[]).some((c) => c.valor === "Ford Autos"));
});

test("relatorio_estoque: pátio + marca combinados (o pedido do Marcos)", async () => {
  const ctx = await ctxFiltros();
  const m = montar({ colunas: ["placa", "modelo", "ano", "km", "dias_patio"], patio: "aeroporto", marca: "Ford Autos" }, ctx);
  const esperado = ctx.snapshot.datasets.veiculos.filter((v) => v.patio.trim() === "AEROPORTO" && v.marca === "Ford Autos");
  assert.deepEqual(m.veiculos.map((v) => v.chassi), esperado.map((v) => v.chassi));
  assert.deepEqual(placas(m), ["FAU0001", "FAU0002"]);
  assert.equal(m.patio, "AEROPORTO");
  assert.deepEqual(m.filtros_extras, [{ rotulo: "Marca", valor: "Ford Autos" }]);
});

test("relatorio_estoque: busca, situação, cor, combustível e faixas (dias, ano, km, preço, idade)", async () => {
  const ctx = await ctxFiltros();
  assert.deepEqual(placas(montar({ ...PEDIDO_MARCOS, busca: "ranger xlt" }, ctx)), ["FAU0001"]);
  assert.deepEqual(placas(montar({ ...PEDIDO_MARCOS, busca: "FAU-0002" }, ctx)), ["FAU0002"], "placa sem hífen, igual à tela");
  assert.deepEqual(placas(montar({ ...PEDIDO_MARCOS, situacao: "negociacao" }, ctx)), ["FAU0001"]);
  assert.deepEqual(placas(montar({ ...PEDIDO_MARCOS, cor: "preto" }, ctx)), ["FAU0001"]);
  assert.deepEqual(placas(montar({ ...PEDIDO_MARCOS, combustivel: "flex" }, ctx)), ["FAU0001"]);

  const todos = ctx.snapshot.datasets.veiculos;
  const entre = (min: number, max: number, f: (v: (typeof todos)[number]) => number | null) =>
    todos.filter((v) => { const x = f(v); return x != null && x >= min && x <= max; }).map((v) => v.placa);
  assert.deepEqual(placas(montar({ ...PEDIDO_MARCOS, dias_min: 90, dias_max: 120 }, ctx)), entre(90, 120, (v) => v.dias_patio));
  assert.deepEqual(placas(montar({ ...PEDIDO_MARCOS, ano_min: 2015, ano_max: 2020 }, ctx)), entre(2015, 2020, (v) => v.ano_modelo));
  assert.deepEqual(placas(montar({ ...PEDIDO_MARCOS, km_min: 80000 }, ctx)), entre(80000, Infinity, (v) => v.km));
  assert.deepEqual(placas(montar({ ...PEDIDO_MARCOS, preco_min: 150000.5, preco_max: 150000.5 }, ctx)), ["FAU0001"], "limite inclusivo no centavo");
  const vazio = montarRelatorioEstoque(ARGS.parse({ ...PEDIDO_MARCOS, preco_min: 150000.51, preco_max: 150000.99 }), ctx) as Obj;
  assert.equal(vazio.erro, "nenhum_veiculo", "um centavo acima não pega");
  // Idade: ano de referência = ano do snapshot (2026); Jeep 2014 → 12 anos.
  assert.deepEqual(placas(montar({ ...PEDIDO_MARCOS, idade_min: 10 }, ctx)), ["JEE0001"]);
  // Repasse da tela: idade ≥ 10, km ≥ 100 mil ou ≥ 50 dias.
  const repasse = montar({ ...PEDIDO_MARCOS, repasse: "sim", marca: "Ford Autos" }, ctx);
  assert.deepEqual(placas(repasse), ["FAU0001", "FAU0003"]);
});

test("relatorio_estoque: classe, FIPE, cautelar e reservado usam as mesmas regras da tela", async () => {
  const ctx = await ctxPadrao();
  const d = ctx.snapshot.datasets;
  const reservados = montar({ ...PEDIDO_MARCOS, reservado: "sim" }, ctx);
  assert.deepEqual(reservados.veiculos.map((v) => v.chassi), d.veiculos.filter((v) => v.cod_proposta != null).map((v) => v.chassi));
  const reprovados = montar({ ...PEDIDO_MARCOS, cautelar: "reprovado" }, ctx);
  assert.deepEqual(reprovados.veiculos.map((v) => v.chassi), d.veiculos.filter((v) => d.cautelares[v.chassi] === "reprovado").map((v) => v.chassi));
  const acima = montar({ ...PEDIDO_MARCOS, fipe: "acima" }, ctx);
  assert.ok(acima.veiculos.some((v) => v.preco_venda === 200000), "+11,1% vs FIPE 180k");
  const sem = montar({ ...PEDIDO_MARCOS, fipe: "sem" }, ctx);
  assert.equal(acima.veiculos.length + montar({ ...PEDIDO_MARCOS, fipe: "abaixo" }, ctx).veiculos.length + sem.veiculos.length <= d.veiculos.length, true);
  assert.ok(sem.veiculos.length > 0);
  const repasse = montar({ ...PEDIDO_MARCOS, classe: "repasse" }, ctx);
  const showroom = montar({ ...PEDIDO_MARCOS, classe: "showroom" }, ctx);
  assert.equal(repasse.veiculos.length + showroom.veiculos.length, d.veiculos.length, "todo carro tem um canal");
});

test("relatorio_estoque: ordenação (dias parado desc, vazios no fim) e limite", async () => {
  const ctx = await ctxFiltros();
  const m = montar({ ...PEDIDO_MARCOS, ordenar_por: "dias_patio" }, ctx);
  const dias = m.veiculos.map((v) => v.dias_patio);
  const comDias = dias.filter((x): x is number => x != null);
  assert.deepEqual(comDias, [...comDias].sort((a, b) => b - a));
  assert.equal(dias[dias.length - 1], null, "sem dias vai para o fim");
  const asc = montar({ ...PEDIDO_MARCOS, ordenar_por: "dias_patio", ordem: "asc" }, ctx).veiculos.map((v) => v.dias_patio);
  assert.deepEqual(asc.filter((x) => x != null), [...comDias].reverse());

  const top = montar({ ...PEDIDO_MARCOS, ordenar_por: "dias_patio", limite: 3 }, ctx);
  assert.equal(top.veiculos.length, 3);
  assert.equal(top.total_filtrado, ctx.snapshot.datasets.veiculos.length);
  assert.deepEqual(top.veiculos.map((v) => v.dias_patio), comDias.slice(0, 3));
});

test("relatorio_estoque: colunas saem NA ORDEM pedida, com as em branco no fim", async () => {
  const ctx = await ctxFiltros();
  const m = montar({ colunas: ["dias_patio", "placa", "km", "ano", "modelo"], colunas_em_branco: ["Preço para venda", "Obs"], marca: "Ford Autos" }, ctx);
  const ws = await abrir(await gerarXlsxRelatorioEstoque(m));
  assert.deepEqual(Array.from({ length: 7 }, (_, i) => ws.getCell(3, i + 1).value), ["Dias parado", "Placa", "KM", "Ano/Modelo", "Modelo", "Preço para venda", "Obs"]);
  assert.equal(ws.getCell(3, 8).value, null);
});

test("relatorio_estoque: linha de meta mostra os filtros aplicados (Pátio | Marca | Dias | Ordem | Limite)", async () => {
  const ctx = await ctxFiltros();
  const m = montar({ ...PEDIDO_MARCOS, patio: "AEROPORTO", marca: "ford autos", dias_min: 10, ordenar_por: "dias_patio", limite: 1 }, ctx);
  const meta = String((await abrir(await gerarXlsxRelatorioEstoque(m))).getCell(2, 1).value);
  assert.match(
    meta,
    /^Data: \d{2}\/\d{2}\/\d{4} {3}\| {3}Pátio: AEROPORTO {3}\| {3}Marca: Ford Autos {3}\| {3}Dias parado: ≥ 10 {3}\| {3}Ordem: Dias parado \(decrescente\) {3}\| {3}Limite: 1 primeiros de 2 {3}\| {3}Total de veículos: 1$/,
  );
  const preco = montar({ ...PEDIDO_MARCOS, preco_min: 50000, preco_max: 150000.5 }, ctx);
  assert.deepEqual(preco.filtros_extras, [{ rotulo: "Preço", valor: "R$ 50.000,00 a R$ 150.000,50" }]);
});

test("construirDefEstoque: sem filtros extras (site), def e meta idênticos aos de sempre", async () => {
  const ctx = await ctxPadrao();
  const vs = ctx.snapshot.datasets.veiculos.slice(0, 2);
  const base = { colunas: ["placa", "km"] as ("placa" | "km")[], filtroLoja: "NAVESA FORD AEROPORTO" };
  assert.deepEqual(construirDefEstoque({ ...base, filtrosExtras: [] }), construirDefEstoque(base));
  assert.ok(!("extras" in construirDefEstoque(base).filtros));
  const metaDe = async (def: ReturnType<typeof construirDefEstoque>) =>
    String((await abrir(Buffer.from(await (await gerarRelatorioEstoque(def, vs)).arrayBuffer()))).getCell(2, 1).value);
  assert.match(await metaDe(construirDefEstoque(base)), /^Data: .+ {3}\| {3}Loja: NAVESA FORD AEROPORTO {3}\| {3}Total de veículos: 2$/);
  assert.match(
    await metaDe(construirDefEstoque({ ...base, filtrosExtras: [{ rotulo: "Marca", valor: "Ford Autos" }] })),
    /\| {3}Loja: NAVESA FORD AEROPORTO {3}\| {3}Marca: Ford Autos {3}\| {3}Total/,
  );
});

test("relatorio_estoque (tool): resposta traz filtros resolvidos, total, snapshot e nome com a marca", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cerebro-rel-"));
  try {
    const repo = new RepoArquivos(dir);
    const avisados: InfoArquivo[] = [];
    const ctx = await ctxFiltros({ servicos: { salvarArquivo: (a) => repo.salvar(a), aoGerarArquivo: (a) => avisados.push(a) } });
    const r = await TOOLS.relatorio_estoque.executar({ colunas: ["placa", "modelo", "ano", "km", "dias_patio"], patio: "AEROPORTO", marca: "ford autos" }, ctx) as Obj;
    assert.equal(r.ok, true);
    assert.equal(r.total_veiculos, 2);
    const f = r.filtros as Obj;
    assert.deepEqual(f.valores_resolvidos, { marca: ["Ford Autos"] });
    assert.deepEqual(f.demais, [{ rotulo: "Marca", valor: "Ford Autos" }]);
    assert.equal((r.snapshot_estoque as Obj).gerado_em_br, "06/11/2026, 06:00");
    assert.match(avisados[0].nome, /^relatorio-estoque-patio-aeroporto-ford-autos-\d{8}-\d{4}\.xlsx$/);
    const erro = await TOOLS.relatorio_estoque.executar({ colunas: ["placa"], marca: "Ferrari" }, ctx) as Obj;
    assert.equal(erro.erro, "valor_filtro_nao_encontrado");
    assert.match(String(erro.mensagem), /Não gere planilha sem esse filtro/);
    assert.equal(avisados.length, 1, "erro de filtro não gera arquivo");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// ───── Ajustes do QA (palavra, ambíguo, recorte, vazio, padrões, snapshot) ─────

test("casaPorPalavra: início do valor ou depois de espaço/pontuação; nunca no meio da palavra", () => {
  assert.equal(casaPorPalavra("DISPONIVEL", "disponível"), true);
  assert.equal(casaPorPalavra("PRONTO/DISPONIVEL", "disponivel"), true);
  assert.equal(casaPorPalavra("INDISPONIVEL", "disponivel"), false);
  assert.equal(casaPorPalavra("Ford Caminhao", "caminhão"), true);
  assert.equal(casaPorPalavra("Ford Autos", "aut"), true);
  assert.equal(casaPorPalavra("Ford Autos", "utos"), false);
  assert.equal(casaPorPalavra("X (Y)", "(y"), true, "termo com caractere de regex é literal");
});

function tabelasSituacao(): Tabelas {
  const t = tabelasFiltros();
  t.veiculos.push(
    veiculoRow({ placa: "IND0001", descricao_situacao: "INDISPONIVEL", cor_externa: "PRETO FOSCO", combustivel: "GASOLINA" }),
    veiculoRow({ placa: "VER0001", cor_externa: "VERMELHO", combustivel: "FLEX/GNV" }),
    veiculoRow({ placa: "VER0002", cor_externa: "VERDE" }),
  );
  return t;
}

test("relatorio_estoque: situação \"disponivel\" não pega INDISPONIVEL; cor/combustível ambíguos viram valor_ambiguo", async () => {
  const ctx = contexto(await snapshotPadrao(tabelasSituacao()));
  const disp = montar({ ...PEDIDO_MARCOS, situacao: "disponivel" }, ctx);
  assert.deepEqual(disp.valores_resolvidos.situacao, ["DISPONIVEL"]);
  assert.ok(!disp.veiculos.some((v) => v.placa === "IND0001"));
  // Exato ganha: "preto" é PRETO, não PRETO FOSCO.
  assert.deepEqual(montar({ ...PEDIDO_MARCOS, cor: "preto" }, ctx).valores_resolvidos.cor, ["PRETO"]);
  const amb = montarRelatorioEstoque(ARGS.parse({ ...PEDIDO_MARCOS, cor: "ver" }), ctx) as Obj;
  assert.equal(amb.erro, "valor_ambiguo");
  assert.deepEqual((amb.candidatas as { valor: string }[]).map((c) => c.valor).sort(), ["VERDE", "VERMELHO"]);
  const comb = montarRelatorioEstoque(ARGS.parse({ ...PEDIDO_MARCOS, combustivel: "gnv" }), ctx);
  assert.ok(!("ok" in comb) && comb.valores_resolvidos.combustivel?.[0] === "FLEX/GNV", "depois de pontuação");
});

test("relatorio_estoque: marca é resolvida dentro do recorte (sem Ford Caminhao num pátio sem caminhão)", async () => {
  const ctx = await ctxFiltros();
  const m = montar({ ...PEDIDO_MARCOS, patio: "AEROPORTO", marca: "ford" }, ctx);
  assert.deepEqual(m.valores_resolvidos.marca, ["FORD", "Ford Autos"]);
  assert.ok(!m.filtros_extras[0].valor.includes("Caminhao"));
  const cam = montarRelatorioEstoque(ARGS.parse({ ...PEDIDO_MARCOS, patio: "AEROPORTO", marca: "caminhao" }), ctx) as Obj;
  assert.equal(cam.erro, "valor_filtro_nao_encontrado", "não existe caminhão no AEROPORTO");
});

test("relatorio_estoque: nenhum carro → nenhum_veiculo com os filtros e SEM arquivo", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cerebro-rel-"));
  try {
    const repo = new RepoArquivos(dir);
    const avisados: InfoArquivo[] = [];
    const ctx = await ctxFiltros({ servicos: { salvarArquivo: (a) => repo.salvar(a), aoGerarArquivo: (a) => avisados.push(a) } });
    const r = await TOOLS.relatorio_estoque.executar({ patio: "AEROPORTO", marca: "jeep", dias_min: 1000 }, ctx) as Obj;
    assert.equal(r.erro, "nenhum_veiculo");
    const f = r.filtros as Obj;
    assert.equal(f.patio, "AEROPORTO");
    assert.deepEqual(f.valores_resolvidos, { marca: ["Jeep"] });
    assert.deepEqual(f.demais, [{ rotulo: "Marca", valor: "Jeep" }, { rotulo: "Dias parado", valor: "≥ 1.000" }]);
    assert.equal(avisados.length, 0);
    assert.deepEqual(await readdir(dir), []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("relatorio_estoque: sem colunas usa o pedido típico (placa, modelo, ano/modelo, km, dias parado)", async () => {
  const ctx = await ctxFiltros();
  const m = montar({ patio: "AEROPORTO" }, ctx);
  const ws = await abrir(await gerarXlsxRelatorioEstoque(m));
  assert.deepEqual(Array.from({ length: 6 }, (_, i) => ws.getCell(3, i + 1).value), ["Placa", "Modelo", "Ano/Modelo", "KM", "Dias parado", null]);
});

test("relatorio_estoque: ordem padrão A→Z em texto e maior primeiro em número; pedido explícito prevalece", async () => {
  const ctx = await ctxFiltros();
  const porPlaca = montar({ ...PEDIDO_MARCOS, ordenar_por: "placa" }, ctx);
  assert.deepEqual(porPlaca.ordenacao, { por: "placa", ordem: "asc" });
  const ps = placas(porPlaca);
  assert.deepEqual(ps, [...ps].sort((a, b) => a.localeCompare(b, "pt-BR")));
  assert.deepEqual(montar({ ...PEDIDO_MARCOS, ordenar_por: "km" }, ctx).ordenacao, { por: "km", ordem: "desc" });
  assert.deepEqual(montar({ ...PEDIDO_MARCOS, ordenar_por: "ano" }, ctx).ordenacao, { por: "ano", ordem: "desc" });
  assert.deepEqual(montar({ ...PEDIDO_MARCOS, ordenar_por: "placa", ordem: "desc" }, ctx).ordenacao, { por: "placa", ordem: "desc" });
  assert.equal(ordemPadrao("modelo"), "asc");
  assert.equal(ordemPadrao("preco_venda"), "desc");
});

test("snapshotEstoque: ISO inválido ou ausente não quebra (data em branco)", async () => {
  const ctx = await ctxPadrao();
  const com = (iso: string | null) => snapshotEstoque({ ...ctx, snapshot: { ...ctx.snapshot, estoqueGeradoEm: iso } });
  assert.deepEqual(com("lixo"), { gerado_em: "lixo", gerado_em_br: null });
  assert.deepEqual(com(null), { gerado_em: null, gerado_em_br: null });
  assert.equal(com("2026-12-08T17:01:01.855Z").gerado_em_br, "08/12/2026, 14:01");
});

// ───── Data de entrada (De/Até) ─────

async function ctxEntradas() {
  const t = tabelasPadrao();
  t.veiculos = [
    veiculoRow({ placa: "ENT0001", data_entrada: brt("2026-11-30", "23:59") }),
    veiculoRow({ placa: "ENT0002", data_entrada: brt("2026-12-01", "00:00") }),
    veiculoRow({ placa: "ENT0003", data_entrada: brt("2026-12-04", "10:00"), patio: "CIAASA" }),
    veiculoRow({ placa: "ENT0004", data_entrada: brt("2026-12-07", "23:30") }),
    veiculoRow({ placa: "ENT0005", data_entrada: brt("2026-12-08", "00:00") }),
    veiculoRow({ placa: "ENT0006", data_entrada: null }),
  ];
  return contexto(await snapshotPadrao(t));
}

test("relatorio_estoque: data_entrada_de/ate inclusivas, pelo dia em Goiânia (23h30 de 07/12 entra no 'até 07/12')", async () => {
  const ctx = await ctxEntradas();
  const m = montar({ ...PEDIDO_MARCOS, data_entrada_de: "2026-12-01", data_entrada_ate: "2026-12-07" }, ctx);
  assert.deepEqual(placas(m), ["ENT0002", "ENT0003", "ENT0004"]);
  assert.deepEqual(m.data_entrada, { de: "2026-12-01", ate: "2026-12-07" });
  assert.deepEqual(m.filtros_extras, [{ rotulo: "Entrada", valor: "01/12/2026 a 07/12/2026" }]);

  assert.deepEqual(placas(montar({ ...PEDIDO_MARCOS, data_entrada_ate: "2026-11-30" }, ctx)), ["ENT0001"]);
  assert.deepEqual(placas(montar({ ...PEDIDO_MARCOS, data_entrada_de: "2026-12-07" }, ctx)), ["ENT0004", "ENT0005"]);
  assert.deepEqual(
    placas(montar({ ...PEDIDO_MARCOS, patio: "AEROPORTO", data_entrada_de: "2026-12-01", data_entrada_ate: "2026-12-07" }, ctx)),
    ["ENT0002", "ENT0004"],
  );
  // Sem o filtro, o carro sem data entra; com qualquer limite, sai.
  assert.equal(montar(PEDIDO_MARCOS, ctx).data_entrada, null);
  assert.ok(placas(montar(PEDIDO_MARCOS, ctx)).includes("ENT0006"));
  assert.ok(!placas(montar({ ...PEDIDO_MARCOS, data_entrada_de: "2000-01-01" }, ctx)).includes("ENT0006"));
});

test("relatorio_estoque: data_entrada inválida é recusada pelo schema; meta e resposta mostram o período", async () => {
  assert.equal(ARGS.safeParse({ data_entrada_de: "07/12/2026" }).success, false);
  assert.equal(ARGS.safeParse({ data_entrada_ate: "2026-02-30" }).success, false);
  assert.equal(ARGS.safeParse({ data_entrada_de: "2026-12-01" }).success, true);

  const ctx = await ctxEntradas();
  const m = montar({ ...PEDIDO_MARCOS, data_entrada_ate: "2026-12-07" }, ctx);
  const meta = String((await abrir(await gerarXlsxRelatorioEstoque(m))).getCell(2, 1).value);
  assert.match(meta, /\| {3}Entrada: até 07\/12\/2026 {3}\| {3}Total de veículos: 4$/);

  const dir = await mkdtemp(join(tmpdir(), "cerebro-rel-ent-"));
  try {
    const repo = new RepoArquivos(dir);
    const ctxTool = contexto(ctx.snapshot, {
      servicos: { salvarArquivo: (a) => repo.salvar(a) },
    });
    const r = await TOOLS.relatorio_estoque.executar(
      ARGS.parse({ data_entrada_de: "2026-12-01", data_entrada_ate: "2026-12-07" }), ctxTool,
    ) as Obj;
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.total_veiculos, 3);
    assert.deepEqual((r.filtros as Obj).data_entrada, { de: "2026-12-01", ate: "2026-12-07" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("relatorio_estoque: data_entrada_de depois de data_entrada_ate é recusada com mensagem clara (superRefine)", async () => {
  const r = SCHEMA_RELATORIO_ESTOQUE.safeParse({ data_entrada_de: "2026-12-07", data_entrada_ate: "2026-12-01" });
  assert.equal(r.success, false);
  assert.match(r.error?.issues[0]?.message ?? "", /data_entrada_de \(2026-12-07\) é depois de data_entrada_ate \(2026-12-01\)/);
  assert.match(r.error?.issues[0]?.message ?? "", /virada do ano/);
  // Mesmo dia e período que cruza a virada do ano passam.
  assert.equal(SCHEMA_RELATORIO_ESTOQUE.safeParse({ data_entrada_de: "2026-12-07", data_entrada_ate: "2026-12-07" }).success, true);
  assert.equal(SCHEMA_RELATORIO_ESTOQUE.safeParse({ data_entrada_de: "2026-12-28", data_entrada_ate: "2027-01-03" }).success, true);
  // A tool aplica a mesma validação.
  const ctx = await ctxEntradas();
  await assert.rejects(
    async () => TOOLS.relatorio_estoque.executar({ data_entrada_de: "2026-12-07", data_entrada_ate: "2026-12-01" }, ctx),
    /é depois de data_entrada_ate/,
  );
});

test("RENAVAM (066, só admin): o cérebro não pede, não descreve e o gerador descarta", () => {
  assert.equal(ARGS.safeParse({ colunas: ["placa", "renavam"] }).success, false);
  assert.equal(ARGS.safeParse({ ordenar_por: "renavam" }).success, false);
  assert.ok(!/renavam/i.test(TOOLS.relatorio_estoque.descricao), "descrição do tool cita RENAVAM");
  const def = construirDefEstoque({ colunas: ["placa", "renavam"], ordem: ["col:placa", "col:renavam"] });
  assert.deepEqual(def.colunas.map((c) => (c.tipo === "catalogo" ? c.key : c.tipo)), ["placa"]);
});
