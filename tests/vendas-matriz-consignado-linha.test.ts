/**
 * Consignado no painel Vendas (17/12/2026, decisão do Marcos "Só na linha"):
 *   - a LINHA da venda consignada mostra custo e margem como uma venda normal (e ordena por ela);
 *   - TODO agregado de margem continua excluindo consignada (regra de 02/10/2026): cards,
 *     gráficos, evolução, visões de margem, blocos do Excel e totais do filtro.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { derivadosVenda, filtrarVendas, FILTROS_VAZIOS, ordenarVendas, totaisFiltro } from "@/lib/export/vendas-matriz/filtrar-vendas";
import { definirCorte, metricasDe, resumirPeriodo } from "@/lib/export/vendas-matriz/resumir-painel";
import { margensPorVenda, montarPonte, diasEstoqueMedio } from "@/lib/export/vendas-matriz/graficos-painel";
import { serieDiaria } from "@/lib/export/vendas-matriz/evolucao";
import { visaoTotalOrigem, visaoPfPj } from "@/lib/export/vendas-matriz/visoes-margens";
import { separarBlocosMargens } from "@/lib/export/vendas-matriz/blocos-margens";
import { calcularDerivadosLinha } from "@/lib/export/vendas-matriz/tipos";
import { linhaVendaMatriz } from "./_mocks";

const COD = 2;
const dia = (d: number) => new Date(`2026-10-${String(d).padStart(2, "0")}T12:00:00-03:00`);

// Própria: 95.000 − (80.000 − 1.000) = 16.000 bruto; − 3.900 despesas = 12.100 de margem.
const PROPRIA = linhaVendaMatriz({ placa: "PRO1A11", chassi: "P1", dataVenda: dia(5) });
// Consignada com margem POSITIVA grande e outra NEGATIVA: se vazarem pros totais, mudam tudo.
const CONSIG_POS = linhaVendaMatriz({ placa: "CON1A11", chassi: "C1", consignado: true, nfEntrada: 20000, dataVenda: dia(5) });
const CONSIG_NEG = linhaVendaMatriz({ placa: "CON2B22", chassi: "C2", consignado: true, nfEntrada: 150000, dataVenda: dia(6), diasEstoque: 300 });
const MES = [PROPRIA, CONSIG_POS, CONSIG_NEG];

const margemPropria = calcularDerivadosLinha(PROPRIA).margemLiquida;

describe("linha da venda consignada mostra custo e margem", () => {
  it("custo de entrada, lucro bruto, margem e % margem calculados como venda normal", () => {
    const d = derivadosVenda(CONSIG_POS);
    assert.equal(d.custoReal, 19000);
    assert.equal(d.lucroBruto, 76000);
    assert.equal(d.margemLiquida, 72100);
    assert.ok(d.pctMargem != null && Math.abs(d.pctMargem - 72100 / 95000) < 1e-12);
    assert.equal(derivadosVenda(CONSIG_NEG).margemLiquida, 95000 - 149000 - 3900);
  });

  it("ordenar por margem usa a margem da consignada (não vai mais pro fim)", () => {
    const desc = ordenarVendas(MES, { chave: "margem", dir: "desc" }, COD).map((l) => l.chassi);
    assert.deepEqual(desc, ["C1", "P1", "C2"]);
    const pct = ordenarVendas(MES, { chave: "pctMargem", dir: "asc" }, COD).map((l) => l.chassi);
    assert.deepEqual(pct, ["C2", "P1", "C1"]);
  });
});

describe("agregados de margem continuam SEM consignada", () => {
  it("metricasDe / resumirPeriodo (cards do Resumo)", () => {
    const m = metricasDe(MES);
    assert.equal(m.qtd, 3);
    assert.equal(m.qtdConsignadas, 2);
    assert.equal(m.qtdComMargem, 1);
    assert.equal(m.margem, margemPropria);
    assert.equal(m.receita, 95000);
    assert.equal(resumirPeriodo(MES, COD).total.margem, margemPropria);
  });

  it("totais do filtro (rodapé da aba Vendas)", () => {
    const t = totaisFiltro(MES);
    assert.equal(t.margem, margemPropria);
    assert.equal(t.qtdSemConsig, 1);
    assert.equal(t.venda, 95000);
  });

  it("filtro 'margem negativa' (Ver vendas dos cards) não traz consignada negativa", () => {
    assert.deepEqual(filtrarVendas(MES, { ...FILTROS_VAZIOS, neg: true }, COD), []);
  });

  it("gráficos: ponte, lucro×prejuízo por venda e dias médio", () => {
    const ponte = montarPonte(MES);
    assert.equal(ponte.consignadas, 2);
    assert.equal(ponte.degraus.find((d) => d.chave === "margem")?.valor, margemPropria);
    assert.deepEqual(margensPorVenda(MES).map((m) => m.linha.chassi), ["P1"]);
    assert.equal(diasEstoqueMedio(MES), PROPRIA.diasEstoque);
  });

  it("evolução diária: margem do dia sem consignada (contagem com)", () => {
    const s = serieDiaria({ linhasMes: MES, linhasMesAnterior: [], mes: 10, ano: 2026, corte: definirCorte(10, 2026, "2026-11-15") });
    assert.equal(s.pontos[4].noDiaQtd, 2);
    assert.equal(s.pontos[4].noDiaMargem, margemPropria);
    assert.equal(s.pontos[5].noDiaQtd, 1);
    assert.equal(s.pontos[5].noDiaMargem, 0);
    assert.equal(s.margemAtual, margemPropria);
  });

  it("visões de margem e blocos do Excel", () => {
    const v = visaoTotalOrigem(MES, COD);
    assert.equal(v.margemTotal, margemPropria);
    assert.equal(v.totalSemConsig, 1);
    assert.equal(v.qtdConsignadas, 2);
    assert.equal(visaoPfPj(MES, COD, false).margemTotal, margemPropria);
    const b = separarBlocosMargens(MES, COD);
    assert.deepEqual(b.total.map((l) => l.chassi), ["P1"]);
    assert.deepEqual(b.proprio.map((l) => l.chassi), ["P1"]);
    // Aba 2 é detalhe: consignada continua listada.
    assert.deepEqual(b.aba2.map((l) => l.chassi), ["P1", "C1", "C2"]);
  });
});
