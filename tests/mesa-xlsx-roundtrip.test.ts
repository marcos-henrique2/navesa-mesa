/**
 * Round-trip do XLSX da mesa (arquitetura §6): gera a rodada fake → grava →
 * reabre com ExcelJS → SIMULA a edição de quem preenche → parseia e casa.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import {
  ABA_DADOS_MESA,
  ABA_OCULTA_MESA,
  construirDefMesa,
  montarWorkbookMesa,
  nomeArquivoMesa,
  ROTULOS_MESA,
} from "@/lib/mesa/xlsx-mesa";
import { casarLinhas, checarArquivoMesa, lerArquivoMesa, type LinhaArquivo } from "@/lib/mesa/parser-upload";
import { duplicadasIguais, agruparPorItem } from "@/lib/mesa/validar";
import type { CabecalhoRodada, ItemRodada } from "@/lib/mesa/tipos";

const RODADA_ID = "6f1c1f0e-8a6b-4f53-9d2a-1b2c3d4e5f60";
const OUTRA_ID = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

function item(id: number, ordem: number, placa: string, chassi: string, custo: number): ItemRodada {
  return {
    id, ordem, chassi, placa,
    cod_empresa: 2, loja_nome: "NAVESA FORD AEROPORTO", patio: "AEROPORTO",
    marca: "FORD", modelo: `MODELO ${ordem}`, ano_fabricacao: 2019, ano_modelo: 2020,
    km: 50000 + ordem, cor: "PRATA", dias_patio: 60 + ordem,
    custo_entrada: custo + 1000, valoriza: 1000, custo_real: custo, fipe: custo * 1.3, preco_venda: custo * 1.2,
  };
}

const ITENS: ItemRodada[] = [
  item(101, 1, "ABC1D23", "9BFZZZ00000000001", 41230.55),
  item(102, 2, "QWE-4R56", "9BFZZZ00000000002", 52870),
  item(103, 3, "RTY7U89", "9BFZZZ00000000003", 118400),
];

const CAB: CabecalhoRodada = {
  id: RODADA_ID,
  numero: 14,
  criado_em: "2026-12-09T11:40:00.000Z",
  filtros: { versao: 1, loja: "NAVESA FORD AEROPORTO", patio: null, extras: [{ rotulo: "Dias parado", valor: "60 a —" }], tela: {} },
};

async function gerar(cab = CAB, obs = false): Promise<ExcelJS.Workbook> {
  const wb = await montarWorkbookMesa(cab, construirDefMesa({ incluirObservacao: obs }), ITENS);
  return reabrir(wb);
}

async function reabrir(wb: ExcelJS.Workbook): Promise<ExcelJS.Workbook> {
  const buf = await wb.xlsx.writeBuffer();
  const novo = new ExcelJS.Workbook();
  await novo.xlsx.load(buf as ArrayBuffer);
  return novo;
}

async function parse(wb: ExcelJS.Workbook) {
  const buf = await wb.xlsx.writeBuffer();
  const r = await lerArquivoMesa(new Uint8Array(buf as ArrayBuffer));
  assert.ok(r.ok, `parse falhou: ${JSON.stringify(!r.ok && r.erro)}`);
  return r;
}

function dados(wb: ExcelJS.Workbook): ExcelJS.Worksheet {
  const ws = wb.getWorksheet(ABA_DADOS_MESA);
  assert.ok(ws);
  return ws;
}

/** Coluna (1-based) pelo rótulo do cabeçalho na linha 3. */
function coluna(ws: ExcelJS.Worksheet, rotulo: string, linhaCab = 3): number {
  const row = ws.getRow(linhaCab);
  for (let c = 1; c <= row.cellCount; c++) if (row.getCell(c).value === rotulo) return c;
  throw new Error(`coluna ${rotulo} não achada`);
}

/** Preenche Mínimo/Compre por na linha da placa. */
function preencher(ws: ExcelJS.Worksheet, placa: string, min: ExcelJS.CellValue, compre: ExcelJS.CellValue) {
  const cPlaca = coluna(ws, "Placa");
  for (let r = 4; r <= ws.rowCount; r++) {
    if (ws.getRow(r).getCell(cPlaca).value === placa) {
      ws.getRow(r).getCell(coluna(ws, ROTULOS_MESA.minimo)).value = min;
      ws.getRow(r).getCell(coluna(ws, ROTULOS_MESA.compre)).value = compre;
      return;
    }
  }
  throw new Error(`placa ${placa} não achada`);
}

function valores(l: LinhaArquivo): [number | null, number | null] {
  const n = (v: LinhaArquivo["minimo"]) => (v.tipo === "ok" ? v.valor : null);
  return [n(l.minimo), n(l.compre)];
}

/** Lê as linhas de dados como matriz de valores (1-based, como row.values). */
function matrizDados(ws: ExcelJS.Worksheet): ExcelJS.CellValue[][] {
  const out: ExcelJS.CellValue[][] = [];
  const cols = ws.getRow(3).cellCount;
  for (let r = 4; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    out.push(Array.from({ length: cols }, (_, i) => row.getCell(i + 1).value));
  }
  return out;
}

function escreverDados(ws: ExcelJS.Worksheet, linhas: ExcelJS.CellValue[][]) {
  linhas.forEach((vals, i) => {
    const row = ws.getRow(4 + i);
    vals.forEach((v, c) => {
      row.getCell(c + 1).value = v;
    });
  });
}

describe("XLSX da mesa: arquivo gerado", () => {
  it("colunas ocultas, aba veryHidden, keywords, proteção leve e validação", async () => {
    const wb = await gerar(CAB, true);
    const ws = dados(wb);
    assert.equal(ws.getColumn(coluna(ws, "ID")).hidden, true);
    assert.equal(ws.getColumn(coluna(ws, "Chassi")).hidden, true);
    assert.equal(ws.getColumn(coluna(ws, "Placa")).hidden, false);

    const oculta = wb.getWorksheet(ABA_OCULTA_MESA);
    assert.ok(oculta);
    assert.equal(oculta.state, "veryHidden");
    assert.equal(oculta.getRow(1).getCell(2).value, RODADA_ID);
    assert.equal(wb.keywords, `mesa:${RODADA_ID}`);

    const prot = (ws as unknown as { sheetProtection: Record<string, unknown> }).sheetProtection;
    assert.equal(prot.sheet, true);
    assert.equal(prot.sort, true);
    assert.equal(prot.autoFilter, true);
    assert.notEqual(prot.formatColumns, true, "reexibir coluna fica proibido");
    assert.equal(prot.hashValue, undefined, "sem senha");

    const cMin = coluna(ws, ROTULOS_MESA.minimo);
    const cCompre = coluna(ws, ROTULOS_MESA.compre);
    for (const c of [cMin, cCompre]) {
      const dv = ws.getRow(4).getCell(c).dataValidation;
      assert.equal(dv.type, "decimal");
      assert.equal(dv.operator, "between");
      assert.equal(ws.getRow(4).getCell(c).protection?.locked, false);
    }
    assert.equal(ws.getRow(4).getCell(coluna(ws, ROTULOS_MESA.observacao)).dataValidation.type, "textLength");
    // Cabeçalho travado, dados não (senão o Excel recusa ordenar).
    assert.notEqual(ws.getRow(3).getCell(cMin).protection?.locked, false);
    assert.equal(ws.getRow(4).getCell(coluna(ws, "Placa")).protection?.locked, false);

    // Ordem das colunas visíveis (decisão A1) e sem TOTAIS/MÉDIA.
    const cab = ws.getRow(3).values as ExcelJS.CellValue[];
    assert.deepEqual(cab.slice(1), [
      "ID", "Chassi", "Placa", "Modelo", "Ano/Modelo", "KM", "Dias parado",
      "Custo Real (Entrada − Valoriza)", "Valoriza (ganhos indiretos)",
      ROTULOS_MESA.minimo, ROTULOS_MESA.compre, ROTULOS_MESA.placaConferencia, ROTULOS_MESA.observacao,
    ]);
    // Coluna de controle visível com a placa repetida (QA M5).
    const cConf = coluna(ws, ROTULOS_MESA.placaConferencia);
    assert.equal(ws.getColumn(cConf).hidden, false);
    assert.equal(ws.getRow(4).getCell(cConf).value, ws.getRow(4).getCell(coluna(ws, "Placa")).value);
    assert.equal(ws.rowCount, 3 + ITENS.length);
    assert.match(String(ws.getRow(2).getCell(1).value), /Rodada R014 · gerada 09\/12\/2026 08:40/);
    // Custo real ao centavo (o arredondamento é só formato de exibição).
    assert.equal(ws.getRow(4).getCell(coluna(ws, "Custo Real (Entrada − Valoriza)")).value, 41230.55);
  });

  it("nome do arquivo usa a data da geração", () => {
    assert.equal(nomeArquivoMesa(CAB), "mesa-2026-12-09-R014.xlsx");
  });

  it("extras entram entre Valoriza e Mínimo", async () => {
    const wb = await montarWorkbookMesa(CAB, construirDefMesa({ extras: ["fipe", "cor_externa"] }), ITENS);
    const cab = (dados(wb).getRow(3).values as ExcelJS.CellValue[]).slice(1);
    assert.deepEqual(cab.slice(8), ["Valoriza (ganhos indiretos)", "Cor", "FIPE", ROTULOS_MESA.minimo, ROTULOS_MESA.compre, ROTULOS_MESA.placaConferencia]);
  });

  it("aceita só .xlsx até 5 MB", () => {
    assert.equal(checarArquivoMesa("a.xlsx", 1000), null);
    assert.deepEqual(checarArquivoMesa("a.xls", 1000), { codigo: "FORMATO_INVALIDO", extensao: "xls" });
    assert.deepEqual(checarArquivoMesa("a.csv", 1000), { codigo: "FORMATO_INVALIDO", extensao: "csv" });
    assert.equal(checarArquivoMesa("a.XLSX", 6 * 1024 * 1024)?.codigo, "ARQUIVO_GRANDE_DEMAIS");
  });
});

describe("XLSX da mesa: edição simulada → parser", () => {
  it("(1) preencher valores: tudo casa por ID, marca da aba oculta", async () => {
    const wb = await gerar();
    const ws = dados(wb);
    preencher(ws, "ABC1D23", 46500, 48900);
    preencher(ws, "QWE-4R56", 55000, 58900);
    const r = await parse(wb);
    assert.deepEqual(r.marca, { fonte: "aba", rodadaId: RODADA_ID, numero: 14 });
    const c = casarLinhas(r.linhas, ITENS);
    assert.deepEqual(c.contagem, { por_id: 3, por_placa: 0, por_chassi: 0 });
    const por = agruparPorItem(c.casadas);
    assert.deepEqual(valores(por.get(101)![0]), [46500, 48900]);
    assert.deepEqual(valores(por.get(102)![0]), [55000, 58900]);
    assert.deepEqual(valores(por.get(103)![0]), [null, null]);
  });

  it("(2) ordenar: linhas invertidas continuam casando pelo ID", async () => {
    const wb = await gerar();
    const ws = dados(wb);
    preencher(ws, "ABC1D23", 46500, 48900);
    escreverDados(ws, matrizDados(ws).reverse());
    const c = casarLinhas((await parse(wb)).linhas, ITENS);
    assert.equal(c.contagem.por_id, 3);
    const l = c.casadas.find((x) => x.itemId === 101)!;
    assert.equal(l.linha, 6, "foi para o fim");
    assert.deepEqual(valores(l), [46500, 48900]);
  });

  it("(3) filtrar: linha escondida pelo filtro ainda é lida", async () => {
    const wb = await gerar();
    const ws = dados(wb);
    preencher(ws, "RTY7U89", 120000, 124900);
    ws.getRow(6).hidden = true;
    const c = casarLinhas((await parse(wb)).linhas, ITENS);
    assert.deepEqual(valores(c.casadas.find((x) => x.itemId === 103)!), [120000, 124900]);
  });

  it("(4) copiar para outra aba: aba nova com cabeçalho e dados, marca preservada", async () => {
    const wb = await gerar();
    const orig = dados(wb);
    preencher(orig, "QWE-4R56", 55000, 58900);
    const copia = wb.addWorksheet("Planilha1");
    for (let r = 3; r <= orig.rowCount; r++) copia.addRow((orig.getRow(r).values as ExcelJS.CellValue[]).slice(1));
    wb.removeWorksheet(orig.id);
    const r = await parse(wb);
    assert.equal(r.aba, "Planilha1");
    assert.equal(r.marca?.rodadaId, RODADA_ID);
    const c = casarLinhas(r.linhas, ITENS);
    assert.equal(c.contagem.por_id, 3);
    assert.deepEqual(valores(c.casadas.find((x) => x.itemId === 102)!), [55000, 58900]);
  });

  it("(5) cópia para pasta nova (sem aba _mesa, sem keywords, sem meta): sem marca, casa por ID", async () => {
    const wb = await gerar();
    const orig = dados(wb);
    preencher(orig, "ABC1D23", 46500, 48900);
    const novo = new ExcelJS.Workbook();
    const ws = novo.addWorksheet("Plan1");
    for (let r = 3; r <= orig.rowCount; r++) ws.addRow((orig.getRow(r).values as ExcelJS.CellValue[]).slice(1));
    const r = await parse(novo);
    assert.equal(r.marca, null);
    const c = casarLinhas(r.linhas, ITENS);
    assert.equal(c.contagem.por_id, 3);
  });

  it("(5b) sem a coluna ID (colou só o visível): casa por placa, com e sem hífen", async () => {
    const wb = await gerar();
    const orig = dados(wb);
    preencher(orig, "QWE-4R56", 55000, 58900);
    const novo = new ExcelJS.Workbook();
    const ws = novo.addWorksheet("Plan1");
    for (let r = 3; r <= orig.rowCount; r++) {
      const v = (orig.getRow(r).values as ExcelJS.CellValue[]).slice(1);
      ws.addRow(v.slice(2)); // sem ID e Chassi
    }
    ws.getRow(3).getCell(1).value = "QWE4R56"; // placa redigitada sem hífen
    const r = await parse(novo);
    assert.equal(r.temColunaId, false);
    const c = casarLinhas(r.linhas, ITENS);
    assert.deepEqual(c.contagem, { por_id: 0, por_placa: 3, por_chassi: 0 });
    assert.deepEqual(valores(c.casadas.find((x) => x.itemId === 102)!), [55000, 58900]);
  });

  it("(5c) sem ID e com placa apagada: cai para o chassi", async () => {
    const wb = await gerar();
    const ws = dados(wb);
    const cId = coluna(ws, "ID");
    const cPlaca = coluna(ws, "Placa");
    ws.getRow(4).getCell(cId).value = null;
    ws.getRow(4).getCell(cPlaca).value = null;
    const c = casarLinhas((await parse(wb)).linhas, ITENS);
    assert.equal(c.contagem.por_chassi, 1);
    assert.equal(c.casadas.find((x) => x.via === "chassi")?.itemId, 101);
  });

  it("(6) mover a coluna Mínimo de lugar: o parser acha pelo rótulo", async () => {
    const wb = await gerar();
    const ws = dados(wb);
    preencher(ws, "ABC1D23", 46500, 48900);
    const cMin = coluna(ws, ROTULOS_MESA.minimo);
    const cModelo = coluna(ws, "Modelo");
    for (let r = 3; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const a = row.getCell(cMin).value;
      row.getCell(cMin).value = row.getCell(cModelo).value;
      row.getCell(cModelo).value = a;
    }
    const c = casarLinhas((await parse(wb)).linhas, ITENS);
    assert.deepEqual(valores(c.casadas.find((x) => x.itemId === 101)!), [46500, 48900]);
  });

  it("(7) valores como texto BR, com R$, e como fórmula", async () => {
    const wb = await gerar();
    const ws = dados(wb);
    preencher(ws, "ABC1D23", "R$ 45.000,50", "45.900");
    preencher(ws, "QWE-4R56", { formula: "50000+5000", result: 55000 }, "R$58900");
    preencher(ws, "RTY7U89", "cento e vinte", -5);
    const r = await parse(wb);
    const por = agruparPorItem(casarLinhas(r.linhas, ITENS).casadas);
    assert.deepEqual(valores(por.get(101)![0]), [45000.5, 45900]);
    assert.deepEqual(valores(por.get(102)![0]), [55000, 58900]);
    assert.deepEqual(por.get(103)![0].minimo, { tipo: "ilegivel", bruto: "cento e vinte" });
    assert.deepEqual(por.get(103)![0].compre, { tipo: "negativo", valor: -5 });
  });

  it("(8) linha duplicada: igual colapsa, diferente bloqueia", async () => {
    const wb = await gerar();
    const ws = dados(wb);
    preencher(ws, "ABC1D23", 46500, 48900);
    const v = (ws.getRow(4).values as ExcelJS.CellValue[]).slice(1);
    ws.addRow(v); // cópia idêntica
    const por = agruparPorItem(casarLinhas((await parse(wb)).linhas, ITENS).casadas);
    assert.equal(por.get(101)!.length, 2);
    assert.equal(duplicadasIguais(por.get(101)!), true);

    const cMin = coluna(ws, ROTULOS_MESA.minimo);
    ws.getRow(ws.rowCount).getCell(cMin).value = 47000;
    const por2 = agruparPorItem(casarLinhas((await parse(wb)).linhas, ITENS).casadas);
    assert.equal(duplicadasIguais(por2.get(101)!), false);
  });

  it("(9) apagar linha: o carro some do arquivo, os outros seguem", async () => {
    const wb = await gerar();
    const ws = dados(wb);
    preencher(ws, "RTY7U89", 120000, 124900);
    ws.spliceRows(5, 1);
    const c = casarLinhas((await parse(wb)).linhas, ITENS);
    assert.deepEqual(c.casadas.map((x) => x.itemId).sort(), [101, 103]);
    assert.deepEqual(valores(c.casadas.find((x) => x.itemId === 103)!), [120000, 124900]);
  });

  it("(10) carro estranho na planilha: fora da rodada", async () => {
    const wb = await gerar();
    const ws = dados(wb);
    const nova = ws.addRow([]);
    nova.getCell(coluna(ws, "Placa")).value = "XYZ9K87";
    nova.getCell(coluna(ws, ROTULOS_MESA.minimo)).value = 30000;
    const c = casarLinhas((await parse(wb)).linhas, ITENS);
    assert.equal(c.foraDaRodada.length, 1);
    assert.equal(c.foraDaRodada[0].placa, "XYZ9K87");
  });

  it("(11) ID colado por cima (ID de um, placa de outro): conflito", async () => {
    const wb = await gerar();
    const ws = dados(wb);
    ws.getRow(4).getCell(coluna(ws, "ID")).value = 102;
    const c = casarLinhas((await parse(wb)).linhas, ITENS);
    const l = c.casadas.find((x) => x.placa === "ABC1D23")!;
    assert.equal(l.itemId, 102);
    assert.equal(l.conflitoIdPlaca, true);
  });

  it("(12) arquivo de outra rodada: a marca aponta para a outra", async () => {
    const wb = await gerar({ ...CAB, id: OUTRA_ID, numero: 11 });
    const r = await parse(wb);
    assert.equal(r.marca?.rodadaId, OUTRA_ID);
    assert.equal(r.marca?.numero, 11);
  });

  it("(13) sem aba _mesa mas com keywords; sem as duas, pela linha de meta", async () => {
    const wb = await gerar();
    wb.removeWorksheet(wb.getWorksheet(ABA_OCULTA_MESA)!.id);
    const r1 = await parse(wb);
    assert.deepEqual(r1.marca, { fonte: "keywords", rodadaId: RODADA_ID, numero: null });
    wb.keywords = "";
    const r2 = await parse(wb);
    assert.deepEqual(r2.marca, { fonte: "meta", rodadaId: null, numero: 14 });
  });

  it("cabeçalho apagado: diz qual rótulo faltou", async () => {
    const wb = await gerar();
    const ws = dados(wb);
    ws.getRow(3).getCell(coluna(ws, ROTULOS_MESA.compre)).value = "xx";
    const buf = await wb.xlsx.writeBuffer();
    const r = await lerArquivoMesa(new Uint8Array(buf as ArrayBuffer));
    assert.deepEqual(r, { ok: false, erro: { codigo: "SEM_CABECALHO", faltando: ["Compre por"] } });
  });

  it("bytes que não são xlsx: ilegível, sem lançar", async () => {
    const r = await lerArquivoMesa(new TextEncoder().encode("isto não é um xlsx"));
    assert.deepEqual(r, { ok: false, erro: { codigo: "ARQUIVO_ILEGIVEL" } });
  });
});

describe("XLSX da mesa: correções do QA", () => {
  it("M5: ordenar só Mínimo/Compre por/Placa (conferência) é bloqueado na linha", async () => {
    const wb = await gerar();
    const ws = dados(wb);
    preencher(ws, "ABC1D23", 45000, 47000);
    preencher(ws, "QWE-4R56", 60000, 62000);
    preencher(ws, "RTY7U89", 125000, 130000);
    // Seleção só das colunas amarelas + controle, ordenada por Mínimo decrescente:
    const cMin = coluna(ws, ROTULOS_MESA.minimo);
    const cCompre = coluna(ws, ROTULOS_MESA.compre);
    const cConf = coluna(ws, ROTULOS_MESA.placaConferencia);
    const bloco = [4, 5, 6].map((r) => [cMin, cCompre, cConf].map((c) => ws.getRow(r).getCell(c).value));
    bloco.sort((a, b) => Number(b[0]) - Number(a[0]));
    bloco.forEach((vals, i) => [cMin, cCompre, cConf].forEach((c, j) => (ws.getRow(4 + i).getCell(c).value = vals[j])));

    const r = await parse(wb);
    assert.equal(r.temPlacaConferencia, true);
    const { casadas } = casarLinhas(r.linhas, ITENS);
    const porItem = new Map(casadas.map((l) => [l.itemId, l]));
    const { validarDecisao } = await import("@/lib/mesa/validar");
    const res = (id: number) => {
      const l = porItem.get(id)!;
      const it = ITENS.find((x) => x.id === id)!;
      return validarDecisao({ item: it, minimo: l.minimo, compre: l.compre, observacao: null, vigente: null, contexto: null, placaConferencia: l.placaConferencia });
    };
    // ABC1D23 (1ª linha) recebeu os valores do RTY7U89: bloqueado, com mensagem clara.
    const r101 = res(101);
    assert.equal(r101.nivel, "bloqueio");
    const msg = r101.ocorrencias.find((o) => o.codigo === "PLACA_CONFERENCIA_DIVERGE");
    assert.ok(msg);
    assert.match(msg.mensagem, /RTY7U89.*ABC1D23/);
    // Linha do meio (QWE-4R56) continua com os próprios valores: sem bloqueio de conferência.
    assert.ok(!res(102).ocorrencias.some((o) => o.codigo === "PLACA_CONFERENCIA_DIVERGE"));
  });

  it("M5: placa de conferência com hífen/minúscula é a mesma placa", async () => {
    const { validarDecisao } = await import("@/lib/mesa/validar");
    const r = validarDecisao({
      item: ITENS[1], minimo: { tipo: "ok", valor: 60000 }, compre: { tipo: "ok", valor: 62000 },
      observacao: null, vigente: null, contexto: null, placaConferencia: "qwe4r56",
    });
    assert.ok(!r.ocorrencias.some((o) => o.codigo.startsWith("PLACA_CONFERENCIA")));
    const vazia = validarDecisao({ ...{ item: ITENS[1], minimo: { tipo: "ok" as const, valor: 60000 }, compre: { tipo: "ok" as const, valor: 62000 } }, observacao: null, vigente: null, contexto: null, placaConferencia: null });
    assert.ok(vazia.ocorrencias.some((o) => o.codigo === "PLACA_CONFERENCIA_VAZIA" && o.nivel === "aviso"));
  });

  it("M2: duas abas com o cabeçalho da mesa → VARIAS_ABAS; com a aba escolhida, lê aquela", async () => {
    const wb = await gerar();
    preencher(dados(wb), "ABC1D23", 45000, 47000);
    const copia = wb.addWorksheet("Mesa (2)");
    dados(wb).eachRow((row, n) => {
      copia.getRow(n).values = row.values as ExcelJS.CellValue[];
    });
    copia.getRow(4).getCell(coluna(copia, ROTULOS_MESA.minimo)).value = 99000;
    const buf = new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer);

    const r = await lerArquivoMesa(buf);
    assert.equal(r.ok, false);
    assert.ok(!r.ok && r.erro.codigo === "VARIAS_ABAS");
    assert.deepEqual(!r.ok && r.erro.codigo === "VARIAS_ABAS" ? r.erro.abas : [], [ABA_DADOS_MESA, "Mesa (2)"]);

    const escolhida = await lerArquivoMesa(buf, { aba: "Mesa (2)" });
    assert.ok(escolhida.ok);
    assert.equal(escolhida.aba, "Mesa (2)");
    assert.deepEqual(valores(escolhida.linhas[0]), [99000, 47000]);
  });

  it("LOW 3: Mínimo/Compre por mostram centavos só quando existem (formatação condicional)", async () => {
    const wb = await montarWorkbookMesa(CAB, construirDefMesa(), ITENS);
    const ws = dados(wb);
    const cf = (ws as unknown as { conditionalFormattings: { ref: string; rules: { type: string; formulae: string[]; style: { numFmt?: string } }[] }[] }).conditionalFormattings;
    for (const rotulo of [ROTULOS_MESA.minimo, ROTULOS_MESA.compre]) {
      const letra = ws.getColumn(coluna(ws, rotulo)).letter;
      const regra = cf.find((c) => c.ref === `${letra}4:${letra}6`);
      assert.ok(regra, rotulo);
      assert.equal(regra.rules[0].style.numFmt, '"R$ "#,##0.00');
      assert.ok(regra.rules[0].formulae[0].includes(`MOD(${letra}4,1)<>0`), regra.rules[0].formulae[0]);
      assert.equal(ws.getRow(4).getCell(coluna(ws, rotulo)).numFmt, '"R$ "#,##0');
    }
    // Sobrevive à gravação (dxf com numFmt) e o valor com centavos volta ao centavo.
    preencher(ws, "ABC1D23", 45000.5, 47000);
    const r = await parse(await reabrir(wb));
    assert.deepEqual(valores(r.linhas[0]), [45000.5, 47000]);
  });
});
