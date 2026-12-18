/**
 * RENAVAM nos relatórios (066): coluna só de admin, busca em lote, falha = "—".
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  COLUNAS_ESTOQUE,
  COLUNAS_ESTOQUE_PUBLICAS,
  colunasOferecidas,
  getColuna,
  semColunasRestritas,
  type VeiculoExportavel,
} from "@/lib/export/colunas-estoque";
import { construirDefEstoque } from "@/lib/export/relatorio/estoque";
import { montarRelatorio } from "@/lib/export/relatorio/motor";
import { CATALOGO_ESTOQUE } from "@/lib/export/colunas-estoque";
import {
  anexarRenavam,
  buscarRenavams,
  lotesDeChassis,
  mapaRenavam,
  type ConsultaRenavam,
} from "@/lib/relatorios/renavam";
import { lerDefinicao, criarDefinicao } from "@/lib/relatorios/definicao";
import { montarLinha } from "@/lib/relatorios/linhas";
import { veiculo as mockVeiculo } from "./_mocks";

describe("catálogo: coluna Renavam só de admin", () => {
  it("existe, é texto e marcada somenteAdmin", () => {
    const c = getColuna("renavam");
    assert.ok(c);
    assert.equal(c.label, "Renavam");
    assert.equal(c.formato, "texto");
    assert.equal(c.somenteAdmin, true);
  });

  it("não é oferecida a quem não é admin nem está nas públicas", () => {
    assert.ok(!COLUNAS_ESTOQUE_PUBLICAS.some((c) => c.key === "renavam"));
    assert.ok(!colunasOferecidas(false).some((c) => c.key === "renavam"));
    assert.ok(colunasOferecidas(true).some((c) => c.key === "renavam"));
    assert.equal(COLUNAS_ESTOQUE_PUBLICAS.length, COLUNAS_ESTOQUE.length - 1);
  });

  it("semColunasRestritas tira só o RENAVAM de quem não é admin, na ordem", () => {
    assert.deepEqual(semColunasRestritas(["placa", "renavam", "km"], false), ["placa", "km"]);
    assert.deepEqual(semColunasRestritas(["placa", "renavam", "km"], true), ["placa", "renavam", "km"]);
  });

  it("gerador descarta a coluna sem permitirSomenteAdmin e mantém com ela", () => {
    const sem = construirDefEstoque({ colunas: ["placa", "renavam"], ordem: ["col:placa", "col:renavam"] });
    assert.deepEqual(sem.colunas.map((c) => (c.tipo === "catalogo" ? c.key : "")), ["placa"]);
    const com = construirDefEstoque({ colunas: ["placa", "renavam"], ordem: ["col:placa", "col:renavam"], permitirSomenteAdmin: true });
    assert.deepEqual(com.colunas.map((c) => (c.tipo === "catalogo" ? c.key : "")), ["placa", "renavam"]);
  });

  it("na planilha vai só o valor (sem indicador de DV) e vazio sem RENAVAM", () => {
    const def = construirDefEstoque({ colunas: ["placa", "renavam"], permitirSomenteAdmin: true });
    const vs: VeiculoExportavel[] = [
      { ...mockVeiculo({ chassi: "A", placa: "AAA1A11" }), renavam: "12345678900", renavam_valido: false },
      mockVeiculo({ chassi: "B", placa: "BBB2B22" }),
    ];
    const m = montarRelatorio(def, vs, CATALOGO_ESTOQUE);
    const json = JSON.stringify(m);
    assert.ok(json.includes("12345678900"));
    assert.ok(!json.includes("⚠"));
  });
});

describe("busca em lote do RENAVAM", () => {
  it("lotes sem repetidos e sem vazios", () => {
    const l = lotesDeChassis(["A", "B", "A", "", "C"], 2);
    assert.deepEqual(l, [["A", "B"], ["C"]]);
  });

  it("uma consulta por lote (sem N+1) e junta o resultado", async () => {
    const chamadas: string[][] = [];
    const consultar: ConsultaRenavam = async (ch) => {
      chamadas.push(ch);
      return { data: ch.map((c) => ({ chassi: c, renavam: ` R${c} `, renavam_valido: c !== "B" })), error: null };
    };
    const chassis = Array.from({ length: 450 }, (_, i) => `C${i}`).concat(["B"]);
    const m = await buscarRenavams(chassis, consultar);
    assert.equal(chamadas.length, 3);
    assert.equal(m.size, 451);
    assert.deepEqual(m.get("B"), { renavam: "RB", valido: false });
    assert.deepEqual(m.get("C0"), { renavam: "RC0", valido: true });
  });

  it("erro, exceção ou vazio (não admin/066 ausente) = mapa vazio", async () => {
    assert.equal((await buscarRenavams(["A"], async () => ({ data: null, error: { message: "relation does not exist" } }))).size, 0);
    assert.equal((await buscarRenavams(["A"], async () => ({ data: [], error: null }))).size, 0);
    assert.equal((await buscarRenavams(["A"], async () => { throw new Error("rede"); })).size, 0);
    let chamou = false;
    assert.equal((await buscarRenavams([], async () => { chamou = true; return { data: [], error: null }; })).size, 0);
    assert.equal(chamou, false);
  });

  it("mapaRenavam ignora linha sem RENAVAM", () => {
    const m = mapaRenavam([
      { chassi: "A", renavam: null, renavam_valido: false },
      { chassi: "B", renavam: "  ", renavam_valido: false },
      { chassi: "C", renavam: "1", renavam_valido: null },
    ]);
    assert.deepEqual([...m.keys()], ["C"]);
    assert.equal(m.get("C")?.valido, true);
  });

  it("anexarRenavam por chassi exato; sem mapa = linha como está", () => {
    const vs: VeiculoExportavel[] = [mockVeiculo({ chassi: "A" }), mockVeiculo({ chassi: "B" })];
    const out = anexarRenavam(vs, new Map([["A", { renavam: "111", valido: true }]]));
    assert.equal(out[0].renavam, "111");
    assert.equal(out[1].renavam, undefined);
    assert.equal(getColuna("renavam")?.getValor(out[1]), null);
    assert.deepEqual(anexarRenavam(vs, new Map()), vs);
  });
});

describe("relatórios salvos com Renavam", () => {
  it("definição com Renavam lê e sem Renavam (antiga) continua igual", () => {
    const def = criarDefinicao({
      colunasCatalogo: ["placa", "renavam"],
      preenchiveis: [],
      filtro: { versao: 1 },
      modo: "automatico",
      gerarId: () => "00000000-0000-4000-8000-000000000000",
    });
    const l = lerDefinicao(JSON.parse(JSON.stringify(def)));
    assert.ok(l.ok);
    if (l.ok) assert.deepEqual(l.def.colunas.map((c) => (c.tipo === "catalogo" ? c.key : "")), ["placa", "renavam"]);
    const antiga = lerDefinicao({ schemaVersion: 1, modo: "automatico", filtros: { versao: 1 }, colunas: [{ tipo: "catalogo", key: "placa" }], totais: {} });
    assert.ok(antiga.ok);
  });

  it("montarLinha usa o mapa de RENAVAM quando vem; sem ele, null", () => {
    const v = mockVeiculo({ chassi: "A", placa: "AAA1A11" });
    const base = { nomeLoja: () => null, fipe: new Map(), fipeConfirmada: new Map(), aaPorPlaca: new Map() };
    const com = montarLinha(v, { ...base, renavam: new Map([["A", { renavam: "111", valido: false }]]) });
    assert.equal(com.renavam, "111");
    assert.equal(com.renavam_valido, false);
    const sem = montarLinha(v, base);
    assert.equal(sem.renavam, null);
  });
});
