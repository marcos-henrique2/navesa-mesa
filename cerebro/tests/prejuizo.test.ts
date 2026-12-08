process.env.TZ = "America/Sao_Paulo";

/**
 * carros_prejuizo (centavo-perfect contra as funções das telas) e exportar_planilha
 * (XLSX/CSV com as mesmas linhas e totais das tools).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { calcMargemVenda } from "@/lib/analytics/margem";
import { montarCustoEstoqueView } from "@/lib/veiculos/custo-estoque-view";
import { prepararDatasetsDeLinhas, type LinhasBrutas } from "@/lib/data/preparar-datasets";
import { TOOLS } from "@cerebro/tools";
import { montarPlanilha, slugArquivo } from "@cerebro/tools/exportar";
import { taxasDaFrota } from "@cerebro/tools/prejuizo";
import { gerarCsv, gerarXlsx, somarTotais, type Planilha } from "@cerebro/export/planilha";
import { RepoArquivos } from "@cerebro/web/arquivos";
import type { InfoArquivo } from "@cerebro/contrato";
import { brt, contexto, snapshotPadrao, tabelasPadrao, vendaRow, veiculoRow, type Tabelas } from "./fixtures";

type Obj = Record<string, unknown>;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Tabelas padrão + casos de prejuízo: consignado no vermelho e carro de estoque com floor plan correndo. */
function tabelas(): Tabelas {
  const t = tabelasPadrao();
  t.vendas.push(
    vendaRow({ placa: "CNS0C01", data_venda: brt("2026-10-22"), valor_venda: 90000, custo_total_final: 99000.33, consignado: true }),
    vendaRow({ placa: "PRJ0P01", data_venda: brt("2026-11-03"), valor_venda: 100000, preco_venda_tabela: 112000,
      total_nota_fabrica: 104000.5, custo_floor_plan: 3200.25, custo_total_final: 109876.54, dias_estoque: 140 }),
  );
  t.veiculos.push(
    // floor plan observado: 2.000 em 100 dias = 20/dia; lucro 600 → vira prejuízo em 30 dias
    veiculoRow({ placa: "FPL0F01", dias_patio: 100, valor_aquisicao: 90000, custo_total: 99400, preco_venda: 100000, custo_forplan: 2000 }),
    // anunciado abaixo do custo
    veiculoRow({ placa: "NEG0N01", dias_patio: 40, valor_aquisicao: 80000, custo_total: 86000.37, preco_venda: 84990, custo_forplan: 800 }),
  );
  return t;
}

function datasetsTela(t: Tabelas) {
  return prepararDatasetsDeLinhas({
    vendas: t.vendas, veiculos: t.veiculos, custos: t.custos,
    meta: t.meta[0], fipe: t.fipe, cautelares: t.cautelar,
  } as unknown as LinhasBrutas);
}

async function prejuizo(input: Obj, t = tabelas()) {
  return TOOLS.carros_prejuizo.executar(input, contexto(await snapshotPadrao(t))) as Promise<Obj>;
}

// ───── vendidos ─────

test("prejuízo vendidos: mesmas vendas e margem ao centavo que calcMargemVenda das telas (sem consignados)", async () => {
  const t = tabelas();
  const r = await prejuizo({ escopo: "vendidos", limite: 100 }, t);
  const v = r.vendidos as { itens: Obj[]; resumo: Obj; total: number };

  const d = datasetsTela(t);
  const esperadas = d.vendas
    .filter((x) => !x.consignado)
    .map((x) => ({ placa: x.placa, m: calcMargemVenda(x, d.custosPorPlaca) }))
    .filter((x) => x.m.margem < 0)
    .sort((a, b) => a.m.margem - b.m.margem);

  assert.ok(esperadas.length >= 4, "fixture precisa ter vendas no prejuízo");
  assert.equal(v.total, esperadas.length);
  assert.deepEqual(v.itens.map((i) => i.placa), esperadas.map((e) => e.placa));
  for (const [i, e] of esperadas.entries()) {
    const item = v.itens[i];
    assert.equal(item.margem, r2(e.m.margem), `${e.placa} margem`);
    assert.equal(item.margem_pct, r2(e.m.margemPct), `${e.placa} margem %`);
    assert.equal(item.custo_total, r2(e.m.custo), `${e.placa} custo`);
    assert.equal(item.valor_venda, r2(e.m.valor), `${e.placa} valor`);
    assert.equal(item.prejuizo, r2(-e.m.margem));
  }
  assert.equal(v.resumo.prejuizo_total, r2(esperadas.reduce((a, e) => a - e.m.margem, 0)));
  assert.equal(v.resumo.consignados_excluidos, 1);
  assert.ok(!v.itens.some((i) => i.placa === "CNS0C01"));
});

test("prejuízo vendidos: consignado entra só com incluir_consignados; ordenar por % muda o ranking", async () => {
  const com = (await prejuizo({ escopo: "vendidos", incluir_consignados: true, limite: 100 })).vendidos as { itens: Obj[] };
  assert.ok(com.itens.some((i) => i.placa === "CNS0C01"));
  const pct = (await prejuizo({ escopo: "vendidos", ordenar: "pct", limite: 100 })).vendidos as { itens: Obj[] };
  const ps = pct.itens.map((i) => i.margem_pct as number);
  assert.deepEqual(ps, [...ps].sort((a, b) => a - b));
});

test("prejuízo vendidos: decomposição oficial soma o custo NBS e a causa aponta entrada/floor plan com valor", async () => {
  const v = (await prejuizo({ escopo: "vendidos", limite: 100 })).vendidos as { itens: Obj[] };
  const prj = v.itens.find((i) => i.placa === "PRJ0P01") as Obj;
  assert.ok(prj);
  const causas = prj.causas as { fator: string; valor: number }[];
  assert.ok(causas.length > 0);
  assert.ok(causas.some((c) => c.fator === "entrada_acima_da_venda" || c.fator === "floor_plan"));
  assert.equal(prj.dias_estoque, 140);
  for (const i of v.itens) {
    const dec = i.decomposicao as Obj;
    if (dec.fonte === "oficial") assert.ok(Math.abs(dec.diferenca_parcelas as number) < 0.05, `${i.placa}: parcelas não fecham`);
  }
});

test("prejuízo vendidos: período e piso em R$/% filtram como esperado", async () => {
  const nov = (await prejuizo({ escopo: "vendidos", inicio: "2026-11-01", fim: "2026-11-30", limite: 100 })).vendidos as { itens: Obj[] };
  assert.deepEqual(nov.itens.map((i) => i.placa).sort(), ["BBB2B23", "PRJ0P01"]);
  const piso = (await prejuizo({ escopo: "vendidos", piso_margem_pct: 5, limite: 100 })).vendidos as { itens: Obj[] };
  assert.ok(piso.itens.every((i) => (i.margem_pct as number) < 5));
  assert.ok(piso.itens.length >= nov.itens.length);
});

// ───── estoque ─────

test("prejuízo estoque: custo e lucro bruto ao centavo de montarCustoEstoqueView; status e projeção pela taxa observada", async () => {
  const t = tabelas();
  const r = await prejuizo({ escopo: "estoque", limite: 100, horizonte_dias: 30 }, t);
  const e = r.estoque as { itens: Obj[]; resumo: Obj };
  const d = datasetsTela(t);

  const neg = e.itens.find((i) => i.placa === "NEG0N01") as Obj;
  const vNeg = d.veiculos.find((x) => x.placa === "NEG0N01");
  assert.ok(neg && vNeg);
  const view = montarCustoEstoqueView(vNeg);
  assert.ok(view);
  assert.equal(neg.status, "no_prejuizo");
  assert.equal(neg.custo_total, r2(view.custo_total));
  assert.equal(neg.lucro_bruto_anunciado, r2(view.lucro_bruto));
  assert.equal(neg.confianca_custo, "oficial_nbs");

  const fpl = e.itens.find((i) => i.placa === "FPL0F01") as Obj;
  assert.ok(fpl);
  assert.equal(fpl.status, "vira_prejuizo_no_horizonte");
  const taxa = fpl.custo_por_dia as Obj;
  assert.equal(taxa.floor_plan_dia, 20);
  assert.equal((fpl.projecao as Obj).entra_no_prejuizo_em_dias, 30);

  // Ordem: no_prejuizo antes de vira_prejuizo; carros ok não aparecem
  const st = e.itens.map((i) => i.status as string);
  assert.ok(st.indexOf("no_prejuizo") < st.indexOf("vira_prejuizo_no_horizonte"));
  assert.ok(!st.includes("ok"));
  // soma do prejuízo se vender pelo anunciado = − Σ lucro dos no_prejuizo (view oficial)
  const noPrej = d.veiculos.map((x) => montarCustoEstoqueView(x)).filter((x) => x && x.lucro_bruto < 0);
  assert.equal(e.resumo.prejuizo_se_vender_pelo_anunciado, r2(-noPrej.reduce((a, x) => a + (x?.lucro_bruto ?? 0), 0)));
});

test("prejuízo estoque: taxa_frota em R$/dia por R$ 100 mil de aquisição (não some no arredondamento)", async () => {
  const t = tabelas();
  const r = await prejuizo({ escopo: "estoque", limite: 100 }, t);
  const tf = (r.estoque as { resumo: Obj }).resumo.taxa_frota as Obj;
  const bruta = taxasDaFrota(datasetsTela(t).veiculos);
  assert.ok(bruta.floor_plan_por_real_dia != null && bruta.floor_plan_por_real_dia < 0.005, "a taxa por R$ 1 arredondaria para 0");
  assert.ok((tf.floor_plan_dia_por_100mil_aquisicao as number) > 0);
  assert.equal(tf.floor_plan_dia_por_100mil_aquisicao, r2(bruta.floor_plan_por_real_dia * 100_000));
  assert.equal(tf.carros_base_floor_plan, bruta.carros_base_floor_plan);
  assert.ok(!("floor_plan_por_real_dia" in tf));
});

test("prejuízo: premissas separam canônico × estimado e citam a taxa diária derivada", async () => {
  const r = await prejuizo({ escopo: "ambos" });
  const p = r.premissas as { canonicos: string[]; estimados: string[]; regras: string[] };
  assert.ok(p.canonicos.some((s) => /calcMargemVenda/.test(s)));
  assert.ok(p.estimados.some((s) => /Floor plan por dia/.test(s)));
  assert.ok(p.regras.some((s) => /Consignados excluídos/.test(s)));
  assert.ok(r.vendidos && r.estoque);
});

// ───── exportar_planilha ─────

test("exportar: XLSX de carros parados tem as mesmas linhas e totais de carros_parados sem limite", async () => {
  const snap = await snapshotPadrao(tabelas());
  const ctx = contexto(snap);
  const args = { dias_min: 30, loja: 2 };
  const tool = TOOLS.carros_parados.executar({ ...args, limite: 100 }, ctx) as Obj;
  const p = await montarPlanilha("carros_parados", args, undefined, ctx) as Planilha;
  assert.ok(!("erro" in p));
  assert.equal(p.linhas.length, tool.total);
  const tot = somarTotais(p);
  assert.equal(r2(tot.custo_aquisicao), tool.capital_travado_total);

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await gerarXlsx(p)) as unknown as Parameters<typeof wb.xlsx.load>[0]);
  const ws = wb.worksheets[0];
  assert.match(String(ws.getCell(1, 1).value), /^NAVESA/);
  assert.equal(ws.getCell(3, 1).value, "Placa");
  const ultima = ws.rowCount;
  assert.equal(ultima, 3 + p.linhas.length + 1, "título + meta + cabeçalho + linhas + TOTAIS");
  assert.equal(ws.getCell(ultima, 1).value, "TOTAIS");
  const colCusto = p.colunas.findIndex((c) => c.chave === "custo_aquisicao") + 1;
  assert.equal(r2(Number(ws.getCell(ultima, colCusto).value)), tool.capital_travado_total);
  const placas = Array.from({ length: p.linhas.length }, (_, i) => ws.getCell(4 + i, 1).value);
  assert.deepEqual(placas, (tool.itens as Obj[]).map((i) => i.placa));
});

test("exportar: CSV pt-BR (BOM, ';', vírgula decimal) e fórmula neutralizada", () => {
  const p: Planilha = {
    titulo: "t", meta: "m", aba: "x",
    colunas: [{ chave: "a", rotulo: "A", formato: "texto" }, { chave: "v", rotulo: "Valor", formato: "moeda" }],
    linhas: [{ a: "=HYPERLINK(\"x\")", v: 1234.5 }, { a: "ok;com ponto e vírgula", v: -2 }],
    totais: ["v"],
  };
  const b = gerarCsv(p);
  assert.deepEqual([...b.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const linhas = b.subarray(3).toString("utf8").trim().split("\r\n");
  assert.equal(linhas[0], "A;Valor");
  assert.equal(linhas[1], `"'=HYPERLINK(""x"")";1234,5`);
  assert.equal(linhas[2], `"ok;com ponto e vírgula";-2`);
  assert.equal(linhas[3], "TOTAIS;1232,5");
});

test("exportar_planilha (tool): grava no servidor, avisa a UI e devolve só nome/linhas/totais; modelo não escolhe caminho", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cerebro-exp-"));
  try {
    const repo = new RepoArquivos(dir);
    const avisados: InfoArquivo[] = [];
    const ctx = contexto(await snapshotPadrao(tabelas()), {
      servicos: { salvarArquivo: (a) => repo.salvar(a), aoGerarArquivo: (a) => avisados.push(a) },
    });
    const r = await TOOLS.exportar_planilha.executar({
      fonte: "carros_prejuizo_estoque", argumentos: { horizonte_dias: 30 }, titulo: "../../Windows/x", formato: "xlsx",
    }, ctx) as Obj;
    assert.equal(r.ok, true);
    assert.equal(avisados.length, 1);
    assert.match(avisados[0].nome, /^windows-x-\d{8}-\d{4}\.xlsx$/);
    const arquivos = await readdir(dir);
    assert.deepEqual(arquivos.sort(), [`${avisados[0].id}.json`, `${avisados[0].id}.xlsx`].sort());
    assert.ok(!JSON.stringify(r).includes(dir), "não devolve caminho");

    const ruim = await TOOLS.exportar_planilha.executar({ fonte: "vendas_periodo", argumentos: { caminho: "C:\\x" } }, ctx) as Obj;
    assert.equal(ruim.erro, "entrada_invalida");

    // Planilha de estoque é só relatorio_estoque: carros_parados e SQL sobre veiculos são recusados.
    const sqlChamado: string[] = [];
    const ctxSql = { ...ctx, servicos: { ...ctx.servicos, sql: async (q: string) => { sqlChamado.push(q); return { origem: "sql_bruto" as const, colunas: ["vendedor"], linhas: [{ vendedor: "X" }], qt_linhas: 1, truncado: false, motivo_truncado: null }; } } };
    const parados = await TOOLS.exportar_planilha.executar({ fonte: "carros_parados", argumentos: { dias_min: 30 } }, ctxSql) as Obj;
    assert.equal(parados.erro, "use_relatorio_estoque");
    for (const sql of [
      "select placa from veiculos_atual where marca ilike '%ford%'",
      "SELECT * FROM public.VEICULOS",
      "select 1 from veiculos_origem",
      "select chassi from veiculos_flags",
      "select v.placa from vendas x join public.veiculos v on v.placa = x.placa",
      'select * from "public"."veiculos_atual"',
    ]) {
      const r = await TOOLS.exportar_planilha.executar({ fonte: "consulta_sql", sql }, ctxSql) as Obj;
      assert.equal(r.erro, "use_relatorio_estoque", sql);
    }
    assert.deepEqual(sqlChamado, [], "SQL de estoque nem chega ao banco");
    assert.equal(avisados.length, 1, "nenhum arquivo novo");
    for (const sql of [
      "select vendedor, count(*) from vendas group by 1",
      "select vendedor, count(*) as veiculos from vendas group by 1",
      "select * from vendas -- cruzar com veiculos depois",
    ]) {
      const analise = await TOOLS.exportar_planilha.executar({ fonte: "consulta_sql", sql }, ctxSql) as Obj;
      assert.equal(analise.ok, true, `SQL fora do estoque continua exportando: ${sql}`);
    }
    const semCanal = await TOOLS.exportar_planilha.executar({ fonte: "carros_parados" }, contexto(await snapshotPadrao())) as Obj;
    assert.equal(semCanal.erro, "exportacao_indisponivel");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("slugArquivo: sem acento, sem barra, sem ponto", () => {
  assert.equal(slugArquivo("Carros parados há 90 dias — Aeroporto"), "carros-parados-ha-90-dias-aeroporto");
  assert.equal(slugArquivo("..\\..\\etc/passwd"), "etc-passwd");
  assert.equal(slugArquivo("###"), "planilha");
});
