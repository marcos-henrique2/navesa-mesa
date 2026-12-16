/**
 * Visão geral (repaginada, PR 3): agregações novas e drill-down para o Estoque.
 *
 * Garante:
 *   - faixas de dias em estoque com limites inclusivos e carro sem `dias_patio` fora;
 *   - clicar numa faixa / segmento abre o Estoque com EXATAMENTE os carros contados
 *     (simulando a tela com `filtrosDaTela` + `filtrarEstoque` + o statusFiltro do hook);
 *   - o drill-down zera todos os filtros persistidos do Estoque;
 *   - vendas por mês batem com o Comparativo mensal (mesmo mês local, `agregarMargem`);
 *   - ordenação da Visão por loja.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  composicaoEstoque,
  contarFaixasDias,
  filtrosDrillEstoque,
  FILTROS_ESTOQUE_VAZIOS,
  ordenarPor,
  vendasPorMes,
} from "@/lib/visao/visao-geral";
import { CHAVES_FILTROS_ZERADAS } from "@/components/veiculos/filtros-iniciais";
import { filtrosDaTela, type EstadoFiltrosTela } from "@/lib/inventory/filtros-estoque";
import { filtrarEstoque } from "@/lib/inventory/filtrar-estoque";
import { classificarPatio } from "@/lib/inventory/status";
import { agregarMargem } from "@/lib/analytics/margem";
import type { VeiculoParsed } from "@/lib/parsers/nbs-xlsx";
import { custo, veiculo, venda } from "./_mocks";

/** O que a tela de Estoque lista com estes filtros persistidos (mesma regra de useVeiculosTable). */
function listaDoEstoque(veiculos: VeiculoParsed[], filtros: Record<string, string>): VeiculoParsed[] {
  const { statusFiltro, ...resto } = filtros;
  const base = filtrarEstoque(veiculos, filtrosDaTela(resto as unknown as EstadoFiltrosTela), { anoRef: 2026 });
  return base.filter((v) => {
    const prep = classificarPatio(v.patio) === "preparacao";
    if (statusFiltro === "real" && prep) return false;
    if (statusFiltro === "prep" && !prep) return false;
    return true;
  });
}

let n = 0;
const carro = (over: Partial<VeiculoParsed>) => veiculo({ chassi: `CH${++n}`, placa: `PLA${n}`, ...over });

const ESTOQUE: VeiculoParsed[] = [
  carro({ dias_patio: 0, valor_aquisicao: 10 }),
  carro({ dias_patio: 30, valor_aquisicao: 20 }),
  carro({ dias_patio: 31, valor_aquisicao: 30, patio: "PREPARAÇÃO" }),
  carro({ dias_patio: 60, valor_aquisicao: 40, patio: "TRANSITO-LOCAL" }),
  carro({ dias_patio: 61, valor_aquisicao: 50, patio: "TRANSITO-LOCAL" }),
  carro({ dias_patio: 90, valor_aquisicao: 60, patio: "SHOWROOM" }),
  carro({ dias_patio: 91, valor_aquisicao: 70, patio: "BLOQUEADO" }),
  carro({ dias_patio: 400, valor_aquisicao: null as unknown as number }),
  carro({ dias_patio: null as unknown as number, valor_aquisicao: 999 }),
];

describe("contarFaixasDias", () => {
  it("conta com limites inclusivos e deixa de fora carro sem dias", () => {
    const f = contarFaixasDias(ESTOQUE);
    assert.deepEqual(f.map((x) => x.qt), [2, 2, 2, 2]);
    assert.deepEqual(f.map((x) => x.custo), [30, 70, 110, 70]);
    assert.deepEqual(f.map((x) => x.rotulo), ["0 a 30", "31 a 60", "61 a 90", "mais de 90"]);
  });

  it("o filtro de cada faixa lista no Estoque exatamente os carros contados", () => {
    for (const f of contarFaixasDias(ESTOQUE)) {
      assert.equal(listaDoEstoque(ESTOQUE, f.filtros).length, f.qt, f.id);
    }
  });

  it("drill-down zera filtros antigos (busca, loja, FIPE...)", () => {
    const [f0] = contarFaixasDias(ESTOQUE);
    assert.equal(f0.filtros.search, "");
    assert.equal(f0.filtros.filtroLoja, "all");
    assert.equal(f0.filtros.diasMax, "30");
    assert.equal(f0.filtros.diasMin, "");
  });

  it("estoque vazio = 4 faixas zeradas", () => {
    assert.deepEqual(contarFaixasDias([]).map((x) => x.qt), [0, 0, 0, 0]);
  });
});

describe("filtrosDrillEstoque", () => {
  it("cobre todas as chaves que o Estoque persiste (exceto modoPrioridade)", () => {
    const esperadas = CHAVES_FILTROS_ZERADAS.filter((k) => k !== "modoPrioridade").sort();
    assert.deepEqual(Object.keys(FILTROS_ESTOQUE_VAZIOS).sort(), esperadas);
  });

  it("sobrepõe só o que foi pedido", () => {
    const f = filtrosDrillEstoque({ filtroLoja: "2" });
    assert.equal(f.filtroLoja, "2");
    assert.equal(f.statusFiltro, "all");
  });
});

describe("composicaoEstoque", () => {
  const segs = composicaoEstoque(ESTOQUE);

  it("soma o estoque inteiro e segue a classificação dos cards", () => {
    assert.deepEqual(
      segs.map((s) => [s.chave, s.qt]),
      [["disponivel", 5], ["transito", 2], ["preparacao", 1], ["outros", 1]],
    );
    assert.equal(segs.reduce((s, x) => s + x.qt, 0), ESTOQUE.length);
  });

  it("preparação e trânsito (pátio único) abrem o Estoque com a mesma contagem", () => {
    for (const chave of ["preparacao", "transito"] as const) {
      const s = segs.find((x) => x.chave === chave);
      assert.ok(s?.destino);
      assert.equal(s.destino.qtNoEstoque, s.qt);
      assert.equal(listaDoEstoque(ESTOQUE, s.destino.filtros).length, s.qt, chave);
    }
  });

  it("disponível com vários pátios abre o estoque real e avisa quantos carros vêm", () => {
    const s = segs.find((x) => x.chave === "disponivel");
    assert.ok(s?.destino);
    assert.equal(s.destino.filtros.statusFiltro, "real");
    assert.equal(listaDoEstoque(ESTOQUE, s.destino.filtros).length, s.destino.qtNoEstoque);
    assert.equal(s.destino.qtNoEstoque, 8);
  });

  it("parados sem pátio único ficam sem clique; segmento vazio sai", () => {
    assert.equal(composicaoEstoque([carro({ patio: "BLOQUEADO" }), carro({ patio: "OFICINA X" })])[0].destino, null);
    assert.deepEqual(composicaoEstoque([carro({ patio: "PREPARAÇÃO" })]).map((s) => s.chave), ["preparacao"]);
  });
});

describe("vendasPorMes", () => {
  it("6 meses terminando no mês da venda mais recente, com mês vazio no meio = 0", () => {
    const vs = [
      venda({ placa: "A", data_venda: new Date(2026, 0, 5) }),
      venda({ placa: "B", data_venda: new Date(2026, 6, 1) }),
      venda({ placa: "C", data_venda: new Date(2026, 8, 30, 23, 0) }),
      venda({ placa: "D", data_venda: new Date(2026, 11, 16) }),
      venda({ placa: "E", data_venda: new Date(2026, 11, 1) }),
      venda({ placa: "F", data_venda: null }),
    ];
    const r = vendasPorMes(vs, {});
    assert.deepEqual(r.map((m) => m.rotulo), ["jul", "ago", "set", "out", "nov", "dez"]);
    assert.deepEqual(r.map((m) => m.qt), [1, 0, 1, 0, 0, 2]);
  });

  it("não inventa meses antes da primeira venda", () => {
    const r = vendasPorMes([venda({ data_venda: new Date(2026, 10, 2) }), venda({ placa: "X", data_venda: new Date(2026, 11, 2) })], {});
    assert.deepEqual(r.map((m) => `${m.rotulo}/${m.ano}`), ["nov/2026", "dez/2026"]);
  });

  it("vira o ano", () => {
    const r = vendasPorMes([venda({ data_venda: new Date(2025, 10, 2) }), venda({ placa: "X", data_venda: new Date(2026, 1, 2) })], {});
    assert.deepEqual(r.map((m) => `${m.rotulo}/${m.ano}`), ["nov/2025", "dez/2025", "jan/2026", "fev/2026"]);
  });

  it("faturamento do mês = agregarMargem().valor (mesmo número do Comparativo mensal)", () => {
    const c = custo({ placa: "AAA1A11", valor_vendido: 123456.78 });
    const vs = [
      venda({ placa: "AAA1A11", data_venda: new Date(2026, 11, 3), valor_venda: 1 }),
      venda({ placa: "BBB2B22", data_venda: new Date(2026, 11, 4), valor_venda: 100000.11 }),
    ];
    const custos = { AAA1A11: c };
    const [dez] = vendasPorMes(vs, custos);
    assert.equal(dez.faturamento, agregarMargem(vs, custos).valor);
    assert.equal(Math.round(dez.faturamento * 100), 22345689);
  });

  it("sem vendas = vazio", () => {
    assert.deepEqual(vendasPorMes([], {}), []);
  });
});

describe("ordenarPor", () => {
  const linhas = [
    { nome: "Campo Grande", dias: 26 as number | null },
    { nome: "Aeroporto", dias: null },
    { nome: "GWM Goiânia", dias: 28 },
  ];

  it("número desc/asc com sem dados sempre no fim", () => {
    assert.deepEqual(ordenarPor(linhas, (l) => l.dias, "desc").map((l) => l.nome), ["GWM Goiânia", "Campo Grande", "Aeroporto"]);
    assert.deepEqual(ordenarPor(linhas, (l) => l.dias, "asc").map((l) => l.nome), ["Campo Grande", "GWM Goiânia", "Aeroporto"]);
  });

  it("texto em ordem alfabética", () => {
    assert.deepEqual(ordenarPor(linhas, (l) => l.nome, "asc").map((l) => l.nome), ["Aeroporto", "Campo Grande", "GWM Goiânia"]);
  });
});
