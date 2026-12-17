/**
 * Painel de Vendas por loja: lista de abas (lojas com venda no ano, nome do cadastro), loja na
 * URL e o Excel das outras lojas (títulos com o nome da loja; Matriz sem mudança).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { COD_EMPRESA_PADRAO, comLojaNaUrl, lerLojaUrl, lojasComVendaNoAno } from "@/lib/export/vendas-matriz/lojas-painel";
import { gerarVendasMatrizWorkbook, nomeArquivoVendasMatriz } from "@/lib/export/vendas-matriz/gerar-workbook";
import { nomesAbas, rotuloLojaExcel, tituloComLoja } from "@/lib/export/vendas-matriz/tipos";
import type { ColetarVendasMatrizResult } from "@/lib/export/vendas-matriz/coletar-dados";
import { linhaVendaMatriz, venda } from "./_mocks";

const em = (iso: string) => new Date(`${iso}T12:00:00-03:00`);
const CADASTRO: Record<number, string> = { 2: "NAVESA FORD AEROPORTO", 31: "NAVESA RENAULT T-63", 82: "CIAASA" };
const nome = (cod: number) => CADASTRO[cod] ?? `Loja ${cod}`;

describe("lojasComVendaNoAno", () => {
  const vendas = [
    venda({ cod_empresa: 31, empresa_nome: "RENAULT T63", data_venda: em("2026-03-01") }),
    venda({ cod_empresa: 2, empresa_nome: "FORD", data_venda: em("2026-01-10") }),
    venda({ cod_empresa: 31, empresa_nome: "NAVESA RENAULT", data_venda: em("2026-05-01") }),
    venda({ cod_empresa: 31, data_venda: em("2026-12-31") }),
    venda({ cod_empresa: 2, data_venda: em("2026-02-10") }),
    venda({ cod_empresa: 82, data_venda: em("2026-06-10") }),
    venda({ cod_empresa: 7, data_venda: em("2026-06-11") }),
    venda({ cod_empresa: 82, data_venda: em("2025-06-10") }), // outro ano
    venda({ cod_empresa: 82, data_venda: null }),
    venda({ cod_empresa: 29, data_venda: em("2026-06-10") }), // loja ignorada
  ];

  it("ordena da que mais vende para a que menos vende (empate: menor código)", () => {
    const r = lojasComVendaNoAno(vendas, 2026, nome);
    assert.deepEqual(
      r.map((l) => [l.cod, l.qtd]),
      [[31, 3], [2, 2], [7, 1], [82, 1]],
    );
  });

  it("agrupa por cod_empresa e usa o nome do cadastro, não o empresa_nome da venda", () => {
    const r = lojasComVendaNoAno(vendas, 2026, nome);
    assert.equal(r.find((l) => l.cod === 31)?.nome, "NAVESA RENAULT T-63");
    assert.equal(r.filter((l) => l.cod === 31).length, 1);
    assert.equal(r.find((l) => l.cod === 7)?.nome, "Loja 7", "sem cadastro: código");
  });

  it("ano sem venda: lista vazia", () => {
    assert.deepEqual(lojasComVendaNoAno(vendas, 2024, nome), []);
  });

  it("limites do ano em Brasília: 31/12 23:59 entra, 01/01 00:00 do ano seguinte não", () => {
    const r = lojasComVendaNoAno(
      [
        venda({ cod_empresa: 2, data_venda: new Date("2026-12-31T23:59:59-03:00") }),
        venda({ cod_empresa: 2, data_venda: new Date("2027-01-01T00:00:00-03:00") }),
        venda({ cod_empresa: 2, data_venda: new Date("2025-12-31T23:59:59-03:00") }),
      ],
      2026,
      nome,
    );
    assert.deepEqual(r, [{ cod: 2, nome: "NAVESA FORD AEROPORTO", qtd: 1 }]);
  });
});

describe("loja na URL", () => {
  it("lê ?loja= tolerante: ausente/inválido = null (painel cai na Matriz)", () => {
    assert.equal(lerLojaUrl(new URLSearchParams("?loja=31")), 31);
    assert.equal(lerLojaUrl(new URLSearchParams("")), null);
    assert.equal(lerLojaUrl(new URLSearchParams("?loja=abc")), null);
    assert.equal(lerLojaUrl(new URLSearchParams("?loja=0")), null);
    assert.equal(lerLojaUrl(new URLSearchParams("?loja=-3")), null);
    assert.equal(COD_EMPRESA_PADRAO, 2);
  });

  it("grava a loja na frente e omite a Matriz", () => {
    assert.equal(comLojaNaUrl("?mes=2026-10&aba=vendas", 31), "?loja=31&mes=2026-10&aba=vendas");
    assert.equal(comLojaNaUrl("", 31), "?loja=31");
    assert.equal(comLojaNaUrl("?mes=2026-10", 2), "?mes=2026-10");
    assert.equal(comLojaNaUrl("?loja=82&mes=2026-10", 31), "?loja=31&mes=2026-10");
  });
});

describe("Excel por loja", () => {
  it("Matriz: nomes de aba, títulos e arquivo de sempre (nomeLoja ignorado)", () => {
    assert.equal(rotuloLojaExcel(2, "QUALQUER NOME"), null);
    assert.deepEqual(nomesAbas(10, 2026, rotuloLojaExcel(2, "X")), nomesAbas(10, 2026));
    assert.equal(nomesAbas(10, 2026).aba1, "VENDAS USADOS OUTUBRO MATRIZ");
    assert.equal(tituloComLoja("VENDIDO TOTAL NAVESA AEROPORTO", null), "VENDIDO TOTAL NAVESA AEROPORTO");
    assert.equal(nomeArquivoVendasMatriz({ codEmpresa: 2, mes: 10, ano: 2026, nomeLoja: "X" }), "vendas-usados-outubro-matriz.xlsx");
  });

  it("outras lojas: nome do cadastro no lugar de MATRIZ, aba com até 31 caracteres e sem caractere proibido", () => {
    const rotulo = rotuloLojaExcel(31, "Navesa Renault T-63");
    assert.equal(rotulo, "NAVESA RENAULT T-63");
    const n = nomesAbas(9, 2026, rotulo);
    assert.equal(n.aba1, "VENDAS SETEMBRO RENAULT T-63");
    assert.equal(n.aba3, "RESUMO SETEMBRO RENAULT T-63");
    assert.equal(tituloComLoja("VENDIDO TOTAL NAVESA AEROPORTO", rotulo), "VENDIDO TOTAL NAVESA RENAULT T-63");
    assert.equal(nomeArquivoVendasMatriz({ codEmpresa: 31, mes: 9, ano: 2026, nomeLoja: "Navesa Renault T-63" }), "vendas-usados-setembro-navesa-renault-t-63.xlsx");

    const longo = nomesAbas(9, 2026, rotuloLojaExcel(40, "NAVESA GWM APARECIDA DE GOIÂNIA / LOJA 2"));
    assert.ok(longo.aba1.length <= 31 && longo.aba3.length <= 31);
    assert.ok(!/[[\]:*?/\\']/.test(longo.aba1 + longo.aba3));
    assert.equal(rotuloLojaExcel(40, "  "), "LOJA 40");
  });

  async function gerar(codEmpresa: number, nomeLoja?: string): Promise<ExcelJS.Workbook> {
    const dados: ColetarVendasMatrizResult = {
      linhasMes: [linhaVendaMatriz({ lojaOrigemCodEmpresa: codEmpresa, lojaOrigemNome: "ESTOQUE X" })],
      nomeLojaPropria: "ESTOQUE X",
      anoAtual: 2026,
      mesAtualIndex: 10,
      vendasAnoAtual: [],
    };
    const blob = await gerarVendasMatrizWorkbook(dados, { codEmpresa, mes: 10, ano: 2026, nomeLoja });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await blob.arrayBuffer());
    return wb;
  }

  it("workbook de outra loja: abas renomeadas, títulos com a loja e sem Play Plan", async () => {
    const wb = await gerar(31, "NAVESA RENAULT T-63");
    const nomes = wb.worksheets.map((w) => w.name);
    assert.ok(nomes.includes("VENDAS OUTUBRO RENAULT T-63"));
    assert.ok(nomes.includes("RESUMO OUTUBRO RENAULT T-63"));
    assert.equal(nomes.some((n) => n.includes("MATRIZ")), false);
    assert.equal(nomes.includes("PLAY PLAN VENDEDOR INFLUENCER"), false);
    const textos: string[] = [];
    for (const ws of wb.worksheets) ws.eachRow((row) => row.eachCell((c) => typeof c.value === "string" && textos.push(c.value)));
    assert.ok(textos.includes("VENDIDO TOTAL NAVESA RENAULT T-63"));
    assert.ok(textos.includes("VENDAS EM OUTUBRO NAVESA RENAULT T-63 (POR PÁTIO)"));
    assert.equal(textos.some((t) => t.includes("AEROPORTO")), false);
  });

  it("workbook da Matriz continua com Play Plan e títulos originais", async () => {
    const wb = await gerar(2, "NAVESA FORD AEROPORTO");
    const nomes = wb.worksheets.map((w) => w.name);
    assert.deepEqual(nomes, Object.values(nomesAbas(10, 2026)).filter((n) => n !== " MÉDIA VENDEDOR 2025"));
  });
});
