/**
 * Repaginada da Vendas Matriz (5a/5b) — nenhum número muda, só a apresentação.
 *
 * - Filtro rápido: recorte vazio devolve a MESMA lista (todos os números idênticos aos de
 *   antes); com recorte, a soma dos recortes bate com o total, centavo a centavo.
 * - Ponte: cada degrau = a cascata da aba Margens / aba MARGENS do Excel; o último degrau =
 *   Margem gerencial do Resumo (`metricasDe`), com igualdade exata.
 * - Lucro × prejuízo por venda e painel do vendedor somam o mesmo que o Resumo.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { LinhaVendaMatriz } from "@/lib/export/vendas-matriz/tipos";
import { metricasDe, resumirPainelMatriz } from "@/lib/export/vendas-matriz/resumir-painel";
import { calcularMetricasBloco } from "@/lib/export/vendas-matriz/aba-margens";
import { CHAVE_AUTO_AVALIAR, chaveVendedor, filtrarVendas, FILTROS_VAZIOS } from "@/lib/export/vendas-matriz/filtrar-vendas";
import { visaoTotalOrigem } from "@/lib/export/vendas-matriz/visoes-margens";
import { rankingVendedores } from "@/lib/export/vendas-matriz/vendedores-painel";
import {
  RECORTE_VAZIO,
  comRecorteNaUrl,
  filtrarRapido,
  filtroVendasComRecorte,
  lerRecorteUrl,
  opcoesVendedorRapido,
  recorteAtivo,
} from "@/lib/export/vendas-matriz/filtro-rapido";
import {
  diasEstoqueMedio,
  margensPorVenda,
  mediaDaLoja,
  montarPonte,
  resumoLucroPrejuizo,
  serieMensalVendedor,
} from "@/lib/export/vendas-matriz/graficos-painel";
import { linhaVendaMatriz } from "./_mocks";

const COD = 2;
const dia = (iso: string) => new Date(`${iso}T12:00:00-03:00`);
const L = (over: Partial<LinhaVendaMatriz>): LinhaVendaMatriz => linhaVendaMatriz({ dataVenda: dia("2026-10-10"), ...over });
const OUTRA = { lojaOrigemCodEmpresa: 5, lojaOrigemNome: "LOJA 5" };
const DESCONHECIDA = { lojaOrigemCodEmpresa: null, lojaOrigemNome: "(origem desconhecida)" };

/** Centavos, consignada, sem NF, custos nulos, Auto Avaliar, sem vendedor, 3 origens. */
const MES: LinhaVendaMatriz[] = [
  L({ placa: "AAA0001", vendedorNome: "ANA", valorVenda: 95000.37, nfEntrada: 80000.11, comissao: 333.33 }),
  L({ placa: "AAA0002", vendedorNome: "ANA", ...OUTRA, valorVenda: 70000.05, nfEntrada: 72000, impostos: null }),
  L({ placa: "AAA0003", vendedorNome: "ANA", consignado: true, valorVenda: 500000 }),
  L({ placa: "AAA0004", vendedorNome: "BRUNO", ...DESCONHECIDA, valorVenda: 50000.99, nfEntrada: null }),
  L({ placa: "AAA0005", vendedorNome: "BRUNO", ...OUTRA, valorVenda: 61000.5, adm: 120.1, despesaGeral: null }),
  L({ placa: "AAA0006", vendedorNome: "MOZAINEL LEILOES", valorVenda: 40000.01, nfEntrada: 45000.02 }),
  L({ placa: "AAA0007", vendedorNome: null, valorVenda: 33333.33, nfEntrada: 30000.3, dataVenda: dia("2026-10-20") }),
  L({ placa: "AAA0008", vendedorNome: "CARLA", clienteTipo: "PJ", valorVenda: 120000.77, nfEntrada: 99000.55, forplan: 1234.56 }),
];

describe("Filtro rápido (recorte)", () => {
  it("recorte vazio = mesma lista: todos os números idênticos aos de hoje", () => {
    assert.equal(filtrarRapido(MES, RECORTE_VAZIO, COD), MES);
    assert.equal(recorteAtivo(RECORTE_VAZIO), false);
    const antes = resumirPainelMatriz({ linhasMes: MES, linhasMesAnterior: [], codEmpresa: COD, mes: 10, ano: 2026, hoje: "2026-12-16" });
    const depois = resumirPainelMatriz({
      linhasMes: filtrarRapido(MES, RECORTE_VAZIO, COD),
      linhasMesAnterior: [],
      codEmpresa: COD,
      mes: 10,
      ano: 2026,
      hoje: "2026-12-16",
    });
    assert.deepEqual(depois, antes);
  });

  it("soma dos recortes por vendedor = total (qtd, receita e margem ao centavo)", () => {
    const total = metricasDe(MES);
    const opcoes = opcoesVendedorRapido(MES, null);
    assert.equal(opcoes.reduce((s, o) => s + o.qtd, 0), MES.length);
    const partes = opcoes.map((o) => metricasDe(filtrarRapido(MES, { vendedor: o.chave, origem: null }, COD)));
    assert.equal(partes.reduce((s, m) => s + m.qtd, 0), total.qtd);
    assert.equal(Math.round(partes.reduce((s, m) => s + m.receita, 0) * 100), Math.round(total.receita * 100));
    assert.equal(Math.round(partes.reduce((s, m) => s + (m.margem ?? 0), 0) * 100), Math.round((total.margem ?? 0) * 100));
  });

  it("soma dos recortes por origem = total", () => {
    const total = metricasDe(MES);
    const partes = (["proprio", "outras", "naoIdentificada"] as const).map((o) => metricasDe(filtrarRapido(MES, { vendedor: null, origem: o }, COD)));
    assert.equal(partes.reduce((s, m) => s + m.qtd, 0), total.qtd);
    assert.equal(Math.round(partes.reduce((s, m) => s + (m.margem ?? 0), 0) * 100), Math.round((total.margem ?? 0) * 100));
  });

  it("chips: mais vendas primeiro; Auto Avaliar e sem vendedor com chave própria; selecionado sem venda continua", () => {
    const o = opcoesVendedorRapido(MES, "ZECA");
    assert.equal(o[0].chave, "ANA");
    assert.equal(o[0].qtd, 3);
    assert.ok(o.some((x) => x.chave === CHAVE_AUTO_AVALIAR && x.rotulo === "Auto Avaliar (leilão)"));
    assert.ok(o.some((x) => x.chave === "ZECA" && x.qtd === 0));
  });

  it("'Ver vendas' de um card no recorte devolve a mesma quantidade do card", () => {
    const r = { vendedor: "ANA", origem: null };
    const recorte = filtrarRapido(MES, r, COD);
    const cardOutras = recorte.filter((l) => l.lojaOrigemCodEmpresa === 5).length;
    const lista = filtrarVendas(MES, { ...FILTROS_VAZIOS, ...filtroVendasComRecorte(r, { origem: "outras" }) }, COD);
    assert.equal(lista.length, cardOutras);
    const todas = filtrarVendas(MES, { ...FILTROS_VAZIOS, ...filtroVendasComRecorte(r, {}) }, COD);
    assert.equal(todas.length, recorte.length);
  });

  it("'Ver as N vendas' do painel do vendedor com recorte de origem: anula a origem e devolve o mês inteiro dele", () => {
    const r = { vendedor: null, origem: "outras" as const };
    const doAna = MES.filter((l) => chaveVendedor(l) === "ANA").length;
    const lista = filtrarVendas(MES, { ...FILTROS_VAZIOS, ...filtroVendasComRecorte(r, { vendedor: "ANA", origem: null }) }, COD);
    assert.equal(lista.length, doAna);
  });

  it("URL ida e volta, separada dos filtros da aba Vendas", () => {
    const r = { vendedor: "JOÃO DA SILVA", origem: "naoIdentificada" as const };
    const q = comRecorteNaUrl("?aba=margens", r);
    const sp = new URLSearchParams(q);
    assert.deepEqual(lerRecorteUrl(sp), r);
    assert.equal(sp.get("aba"), "margens");
    assert.equal(sp.get("vendedor"), null);
    assert.equal(comRecorteNaUrl("", RECORTE_VAZIO), "");
    assert.deepEqual(lerRecorteUrl(new URLSearchParams("?ro=lua")), RECORTE_VAZIO);
  });
});

describe("Ponte Receita → Margem gerencial", () => {
  const p = montarPonte(MES);
  const porChave = new Map(p.degraus.map((d) => [d.chave, d]));

  it("último degrau = Margem gerencial do Resumo, exatamente", () => {
    const resumo = metricasDe(MES);
    assert.equal(porChave.get("margem")?.valor, resumo.margem);
    assert.equal(porChave.get("receita")?.valor, resumo.receita);
    assert.equal(p.consignadas, resumo.qtdConsignadas);
  });

  it("cada degrau = bloco da aba MARGENS do Excel (coluna Total da aba Margens)", () => {
    const m = calcularMetricasBloco(MES.filter((l) => !l.consignado));
    assert.equal(porChave.get("custo")?.valor, -m.custoRealTotal);
    assert.equal(porChave.get("lucroBruto")?.valor, m.lucroBrutoTotal);
    assert.equal(porChave.get("despesaGeral")?.valor, -m.despesaGeralTotal);
    assert.equal(porChave.get("forplan")?.valor, -m.forplanTotal);
    assert.equal(porChave.get("impostos")?.valor, -m.impostosTotal);
    assert.equal(porChave.get("comissao")?.valor, -m.comissaoTotal);
    assert.equal(porChave.get("adm")?.valor, -m.admTotal);
    const total = visaoTotalOrigem(MES, COD).colunas.find((c) => c.id === "total");
    assert.equal(total?.metricas.margemLiquidaTotal, porChave.get("margem")?.valor);
  });

  it("soma por venda de cada degrau = valor do degrau (lista da gaveta fecha)", () => {
    for (const d of p.degraus) {
      const soma = p.linhas.reduce((s, l) => s + (d.porVenda(l) ?? 0), 0);
      assert.equal(Math.round(soma * 100), Math.round(d.valor * 100), d.chave);
    }
  });

  it("descontos descem a partir do nível anterior; resultados partem do zero", () => {
    for (const d of p.degraus) {
      if (d.tipo === "desconto") assert.ok(Math.abs(d.ate - d.de - d.valor) < 1e-6, d.chave);
      else assert.equal(d.de, 0);
    }
  });
});

describe("Lucro × prejuízo por venda", () => {
  it("uma barra por venda com margem (sem consignada, sem venda sem NF); soma = Margem gerencial", () => {
    const v = margensPorVenda(MES);
    assert.equal(v.length, MES.filter((l) => !l.consignado && l.nfEntrada != null).length);
    assert.ok(v.every((x, i) => i === 0 || v[i - 1].margem >= x.margem));
    const r = resumoLucroPrejuizo(v);
    assert.equal(Math.round((r.somaLucro + r.somaPrejuizo) * 100), Math.round((metricasDe(MES).margem ?? 0) * 100));
    assert.equal(r.qtdLucro + r.qtdPrejuizo, v.filter((x) => x.margem !== 0).length);
  });
});

describe("Painel do vendedor", () => {
  const ANO: LinhaVendaMatriz[] = [
    ...MES,
    L({ placa: "BBB0001", vendedorNome: "ANA", valorVenda: 80000, dataVenda: dia("2026-01-15") }),
    L({ placa: "BBB0002", vendedorNome: "ANA", valorVenda: 81000.12, dataVenda: dia("2026-03-31") }),
    L({ placa: "BBB0003", vendedorNome: "BRUNO", valorVenda: 82000, dataVenda: dia("2026-03-02") }),
    L({ placa: "BBB0004", vendedorNome: "ANA", valorVenda: 99000, dataVenda: dia("2026-11-02") }),
  ];

  it("mês a mês jan→mês selecionado; cada mês = metricasDe das vendas dele no mês", () => {
    const s = serieMensalVendedor(ANO, "ANA", 10);
    assert.equal(s.length, 10);
    assert.deepEqual(s.map((m) => m.metricas.qtd), [1, 0, 1, 0, 0, 0, 0, 0, 0, 3]);
    assert.deepEqual(s[9].metricas, metricasDe(MES.filter((l) => chaveVendedor(l) === "ANA")));
    assert.equal(s[1].metricas.margem, null);
  });

  it("média da loja = total dos vendedores ÷ nº de vendedores (sem Auto Avaliar e sem vendedor)", () => {
    const r = rankingVendedores(MES, null);
    const chaves = r.vendedores.map((v) => v.chave);
    assert.deepEqual([...chaves].sort(), ["ANA", "BRUNO", "CARLA"]);
    const m = mediaDaLoja(MES, chaves);
    const time = MES.filter((l) => chaves.includes(chaveVendedor(l)));
    assert.equal(m.qtd, time.length / 3);
    assert.equal(m.margemPct, metricasDe(time).margemPct);
    assert.equal(m.diasEstoque, diasEstoqueMedio(time));
  });
});
