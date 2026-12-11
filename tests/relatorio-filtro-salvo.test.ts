import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  descreverFiltroSalvo,
  filtroSalvoDaTela,
  filtroSalvoParaFiltrosEstoque,
  lerFiltroSalvo,
} from "@/lib/relatorios/filtro-salvo";
import type { EstadoFiltrosTela } from "@/lib/inventory/filtros-estoque";

const VAZIO: EstadoFiltrosTela = {
  filtroLoja: "all", filtroMarca: "all", filtroCor: "all", filtroComb: "all", filtroSituacao: "all", filtroPatio: "all",
  filtroClasse: "all", filtroFipe: "all", filtroCautelar: "all", filtroFlag: "all", filtroRepasse: "all", filtroReservado: "all",
  anoMin: "", anoMax: "", kmMin: "", kmMax: "", precoMin: "", precoMax: "", diasMin: "", diasMax: "",
  idadeMin: "", idadeMax: "", margemMin: "", margemMax: "", dataEntradaDe: "", dataEntradaAte: "", search: "",
};

describe("filtro salvo v1", () => {
  it("lê os 6 filtros aprovados, com vários pátios", () => {
    const r = lerFiltroSalvo({ versao: 1, patios: ["AEROPORTO", "OFICINA NAVESA AEROPORTO"], lojas: [2], diasMin: 30 });
    assert.ok(r.ok);
    if (r.ok) {
      const f = filtroSalvoParaFiltrosEstoque(r.filtro);
      assert.deepEqual(f.patios, ["AEROPORTO", "OFICINA NAVESA AEROPORTO"]);
      assert.deepEqual(f.lojas, [2]);
      assert.equal(f.diasMin, 30);
      assert.equal(f.marcas, null);
    }
  });

  it("filtro desconhecido = erro visível (nunca ignorado)", () => {
    const r = lerFiltroSalvo({ versao: 1, patios: ["AEROPORTO"], cor: ["PRETO"] });
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.erro, /cor/);
  });

  it("versão desconhecida e lixo = erro", () => {
    assert.equal(lerFiltroSalvo({ versao: 2 }).ok, false);
    assert.equal(lerFiltroSalvo(null).ok, false);
    assert.equal(lerFiltroSalvo({ versao: 1, diasMin: -1 }).ok, false);
    assert.equal(lerFiltroSalvo({ versao: 1, dataEntradaDe: "2026-02-31" }).ok, false);
    assert.equal(lerFiltroSalvo({ versao: 1, patios: "AEROPORTO" }).ok, false);
  });

  it("da tela: salva os 6, lista o que ficou de fora", () => {
    const { filtro, naoSalvos } = filtroSalvoDaTela(
      { ...VAZIO, filtroPatio: "AEROPORTO", filtroLoja: "2", diasMin: "30", filtroCor: "PRETO", search: "ranger" },
      { statusFiltro: "real" },
    );
    assert.deepEqual(filtro, { versao: 1, lojas: [2], patios: ["AEROPORTO"], diasMin: 30 });
    assert.deepEqual(naoSalvos, ["Cor", "Busca", "Status (estoque real/preparação)"]);
  });

  it("descrição legível", () => {
    assert.equal(descreverFiltroSalvo({ versao: 1 }), "Estoque inteiro");
    assert.equal(
      descreverFiltroSalvo({ versao: 1, patios: ["AEROPORTO", "OFICINA NAVESA AEROPORTO"], diasMin: 30 }),
      "Pátio = AEROPORTO, OFICINA NAVESA AEROPORTO · Dias parado ≥ 30",
    );
  });
});
