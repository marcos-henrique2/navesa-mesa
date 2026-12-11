/**
 * Caracterização de `filtrarEstoque` (src/lib/inventory/filtrar-estoque.ts): o Estoque passou a
 * chamar esta função em vez do `veiculos.filter(...)` inline de `useVeiculosTable`. Prova que,
 * para as mesmas entradas, a lista (carros E ordem) é idêntica à do código inline anterior,
 * inclusive com o "modo prioridade". Também cobre o filtro de várias lojas (relatórios salvos).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { filtrarEstoque } from "@/lib/inventory/filtrar-estoque";
import {
  filtrosDaTela,
  passaFiltrosEstoque,
  type ApoioFiltrosEstoque,
  type EstadoFiltrosTela,
} from "@/lib/inventory/filtros-estoque";
import type { VeiculoParsed } from "@/lib/parsers/tipos-nbs";

function veiculo(i: number): VeiculoParsed {
  return {
    cod_empresa: [2, 9, 82, 86][i % 4],
    chassi: `CH${String(i).padStart(6, "0")}`,
    placa: i % 4 === 0 ? `ABC-${1000 + i}` : `ABC${1000 + i}`,
    marca: [null, "Ford Autos", "Jeep"][i % 3],
    modelo: ["RANGER XLT", "COMPASS", "KA SE"][i % 3],
    ano_fabricacao: 2012 + (i % 12),
    ano_modelo: i % 9 === 0 ? null : 2013 + (i % 12),
    cor_externa: ["PRETO", "BRANCO"][i % 2],
    combustivel: ["FLEX", "DIESEL"][i % 2],
    km: (i * 7919) % 160000,
    patio: [" AEROPORTO ", "OFICINA NAVESA AEROPORTO", "MATRIZ", "PREPARAÇÃO"][i % 4],
    descricao_situacao: i % 10 === 0 ? null : ["DISPONIVEL", "EM NEGOCIAÇÃO"][i % 2],
    preco_venda: 50000 + ((i * 3571) % 200000),
    valor_aquisicao: 40000 + i * 100,
    custo_total: 45000 + ((i * 2713) % 180000),
    dias_patio: i % 14 === 0 ? null : (i * 17) % 220,
    data_entrada: i % 6 === 0 ? null : `2026-${String(1 + (i % 12)).padStart(2, "0")}-15`,
    vendedor_recebeu: null,
    cod_proposta: null,
    valoriza: 0,
  } as VeiculoParsed;
}

const VEICULOS = Array.from({ length: 120 }, (_, i) => veiculo(i));
const APOIO: ApoioFiltrosEstoque = { anoRef: 2026, precoFipe: () => null };

const VAZIO: EstadoFiltrosTela = {
  filtroLoja: "all", filtroMarca: "all", filtroCor: "all", filtroComb: "all", filtroSituacao: "all", filtroPatio: "all",
  filtroClasse: "all", filtroFipe: "all", filtroCautelar: "all", filtroFlag: "all", filtroRepasse: "all", filtroReservado: "all",
  anoMin: "", anoMax: "", kmMin: "", kmMax: "", precoMin: "", precoMax: "", diasMin: "", diasMax: "",
  idadeMin: "", idadeMax: "", margemMin: "", margemMax: "", dataEntradaDe: "", dataEntradaAte: "", search: "",
};

/** Cópia LITERAL do `veiculos.filter(...)` de `useVeiculosTable` antes desta extração. */
function inlineAnterior(
  veiculos: VeiculoParsed[],
  e: EstadoFiltrosTela,
  modoPrioridade: { codsLoja: number[] } | null,
  atencao: Set<string>,
): VeiculoParsed[] {
  const filtros = filtrosDaTela(e);
  return veiculos.filter((v) => {
    if (modoPrioridade) {
      if (!modoPrioridade.codsLoja.includes(v.cod_empresa)) return false;
      if (!atencao.has(v.chassi)) return false;
    }
    return passaFiltrosEstoque(v, filtros, APOIO);
  });
}

const VARIACOES: Partial<EstadoFiltrosTela>[] = [
  {},
  { filtroLoja: "2" }, { filtroLoja: "82" },
  { filtroPatio: "AEROPORTO" }, { filtroPatio: "OFICINA NAVESA AEROPORTO" },
  { filtroMarca: "Jeep" }, { filtroSituacao: "EM NEGOCIAÇÃO" },
  { diasMin: "30" }, { diasMax: "90" }, { diasMin: "10", diasMax: "120" },
  { dataEntradaDe: "2026-03-01" }, { dataEntradaAte: "2026-08-31" },
  { anoMin: "2016" }, { kmMax: "80000" }, { search: "abc1004" }, { search: "ranger" },
];

describe("filtrarEstoque = filtro inline anterior do Estoque", () => {
  const atencao = new Set(VEICULOS.filter((_, i) => i % 3 === 0).map((v) => v.chassi));
  for (const modo of [null, { codsLoja: [2, 82] }]) {
    it(`mesmos carros, mesma ordem (pares de filtros, prioridade ${modo ? "ligada" : "desligada"})`, () => {
      for (const a of VARIACOES) {
        for (const b of VARIACOES) {
          const e = { ...VAZIO, ...a, ...b };
          const pre = modo
            ? (v: VeiculoParsed) => modo.codsLoja.includes(v.cod_empresa) && atencao.has(v.chassi)
            : undefined;
          const novo = filtrarEstoque(VEICULOS, filtrosDaTela(e), APOIO, pre).map((v) => v.chassi);
          const antigo = inlineAnterior(VEICULOS, e, modo, atencao).map((v) => v.chassi);
          assert.deepEqual(novo, antigo, JSON.stringify(e));
        }
      }
    });
  }

  it("várias lojas: cod_empresa em alguma da lista; lista vazia = nenhum carro", () => {
    const r = filtrarEstoque(VEICULOS, { lojas: [9, 86] }, APOIO);
    assert.ok(r.length > 0);
    assert.ok(r.every((v) => v.cod_empresa === 9 || v.cod_empresa === 86));
    assert.equal(r.length, VEICULOS.filter((v) => v.cod_empresa === 9 || v.cod_empresa === 86).length);
    assert.equal(filtrarEstoque(VEICULOS, { lojas: [] }, APOIO).length, 0);
  });

  it("vários pátios (Pátio Aeroporto = AEROPORTO + OFICINA NAVESA AEROPORTO)", () => {
    const r = filtrarEstoque(VEICULOS, { patios: ["AEROPORTO", "OFICINA NAVESA AEROPORTO"] }, APOIO);
    assert.equal(r.length, VEICULOS.filter((v) => v.patio.trim().includes("AEROPORTO")).length);
  });
});
