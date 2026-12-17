/**
 * Consignados no Estoque (migration 065, 17/12/2026):
 *   - FILTRO_ESTOQUE traz próprios (U/N) e consignados (C/S);
 *   - trava de sanidade conta os dois separados (próprios 900–1.300, consignados ≤ 150);
 *   - mapeamento CONSIGNATO → `consignado` e ida/volta no banco;
 *   - removerVendasFantasma preserva venda anterior à reentrada;
 *   - filtro "Consignado" e faixa da tela de Estoque.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  FILTRO_ESTOQUE,
  MAX_CONSIGNADOS_PLAUSIVEL,
  avaliarContagemEstoque,
} from "../scripts/sync-nbs/sync-veiculos";
import { mapearVeiculo } from "../scripts/sync-nbs/mapear-veiculo";
import { escolherVendasFantasma } from "../scripts/sync-nbs/gravar";
import { veiculoFromRow, veiculoToRow, type VeiculoRow } from "@/lib/data/mappers/veiculos";
import { filtrosDaTela, passaFiltrosEstoque, type EstadoFiltrosTela } from "@/lib/inventory/filtros-estoque";
import { filtroSalvoDaTela } from "@/lib/relatorios/filtro-salvo";
import { descreverFiltros } from "@/lib/mesa/filtros";
import { resumirConsignados } from "@/lib/veiculos/consignados-estoque";
import { veiculo } from "./_mocks";

describe("FILTRO_ESTOQUE com consignados", () => {
  it("traz os dois ramos, cada um com o par NOVO_USADO/CONSIGNATO certo", () => {
    assert.match(FILTRO_ESTOQUE, /\(v\.NOVO_USADO = 'U' AND v\.CONSIGNATO = 'N'\) OR \(v\.NOVO_USADO = 'C' AND v\.CONSIGNATO = 'S'\)/);
    assert.match(FILTRO_ESTOQUE, /v\.STATUS = 'E'/);
    assert.match(FILTRO_ESTOQUE, /DATA_VENDA IS NULL OR v\.DATA_VENDA = TO_DATE\('1899-12-30'/);
  });
});

describe("avaliarContagemEstoque (trava de sanidade)", () => {
  it("números de 17/12/2026 (1.068 próprios + 36 consignados) passam", () => {
    assert.deepEqual(avaliarContagemEstoque({ proprios: 1068, consignados: 36 }), { plausivel: true, motivo: null });
  });

  it("faixa dos próprios continua 900–1.300 (limites inclusivos)", () => {
    assert.equal(avaliarContagemEstoque({ proprios: 900, consignados: 0 }).plausivel, true);
    assert.equal(avaliarContagemEstoque({ proprios: 1300, consignados: 0 }).plausivel, true);
    assert.equal(avaliarContagemEstoque({ proprios: 899, consignados: 0 }).plausivel, false);
    assert.equal(avaliarContagemEstoque({ proprios: 1301, consignados: 0 }).plausivel, false);
  });

  it("consignados contam à parte: não ajudam próprios a entrar na faixa", () => {
    assert.equal(avaliarContagemEstoque({ proprios: 880, consignados: 40 }).plausivel, false);
  });

  it(`aborta com mais de ${MAX_CONSIGNADOS_PLAUSIVEL} consignados e diz quantos`, () => {
    assert.equal(MAX_CONSIGNADOS_PLAUSIVEL, 150);
    assert.equal(avaliarContagemEstoque({ proprios: 1068, consignados: 150 }).plausivel, true);
    const r = avaliarContagemEstoque({ proprios: 1068, consignados: 151 });
    assert.equal(r.plausivel, false);
    assert.match(r.motivo ?? "", /151 consignados/);
  });

  it("o aviso de próprios não cita mais só CONSIGNATO='N' como se fosse o filtro todo", () => {
    const r = avaliarContagemEstoque({ proprios: 10, consignados: 0 });
    assert.match(r.motivo ?? "", /10 carros próprios/);
  });
});

describe("mapearVeiculo — consignado (CONSIGNATO)", () => {
  it("'S' → true; 'N' → false; ausente → false", () => {
    assert.equal(mapearVeiculo({ CONSIGNATO: "S" }).veiculo.consignado, true);
    assert.equal(mapearVeiculo({ CONSIGNATO: "N" }).veiculo.consignado, false);
    assert.equal(mapearVeiculo({}).veiculo.consignado, false);
  });

  it("CONSIGNATO não vira campo sem fonte nos warnings", () => {
    assert.ok(!mapearVeiculo({}).camposSemFonte.includes("consignado"));
  });

  it("custo do consignado é o mesmo campo do NBS dos outros (TOTAL_NOTA_FABRICA)", () => {
    const { veiculo: v } = mapearVeiculo({ CONSIGNATO: "S", TOTAL_NOTA_FABRICA: 87500.5, CUSTO_TOTAL: 90000 });
    assert.equal(v.valor_aquisicao, 87500.5);
    assert.equal(v.custo_total, 90000);
  });
});

describe("veiculoToRow / veiculoFromRow — consignado", () => {
  it("vai pro insert de veiculos", () => {
    assert.equal(veiculoToRow(veiculo({ consignado: true }), 1).consignado, true);
    assert.equal(veiculoToRow(veiculo(), 1).consignado, false);
  });

  it("volta do banco; linha sem a coluna (antes da 065) = false", () => {
    const base = { ...veiculoToRow(veiculo(), 7), snapshot_id: 7 } as unknown as VeiculoRow;
    assert.equal(veiculoFromRow({ ...base, consignado: true }).consignado, true);
    const { consignado: _sem, ...semColuna } = base;
    void _sem;
    assert.equal(veiculoFromRow(semColuna as VeiculoRow).consignado, false);
  });
});

describe("escolherVendasFantasma — reentrada de consignado", () => {
  const ENTRADA = new Date("2026-11-20T03:00:00Z"); // 20/11/2026 00:00 em Brasília

  it("preserva as 2 vendas legítimas de reentrada (venda antes da entrada atual)", () => {
    const estoque = [
      { chassi: "LJXCU3BB6THF16858", data_entrada: ENTRADA },
      { chassi: "WV1DA42H2PA013464", data_entrada: ENTRADA },
    ];
    const vendas = [
      { chassi: "LJXCU3BB6THF16858", data_venda: "2026-08-15T03:00:00+00:00" },
      { chassi: "WV1DA42H2PA013464", data_venda: "2026-11-19T03:00:00+00:00" },
    ];
    assert.deepEqual(escolherVendasFantasma(estoque, vendas), []);
  });

  it("apaga venda no dia da entrada ou depois (venda desfeita, carro voltou)", () => {
    const estoque = [
      { chassi: "A", data_entrada: ENTRADA },
      { chassi: "B", data_entrada: ENTRADA },
    ];
    const vendas = [
      { chassi: "A", data_venda: "2026-11-20T03:00:00+00:00" }, // mesmo dia
      { chassi: "B", data_venda: "2026-12-01T03:00:00+00:00" },
    ];
    assert.deepEqual(escolherVendasFantasma(estoque, vendas).sort(), ["A", "B"]);
  });

  it("compara pelo DIA em Brasília (23h de 19/11 BRT é antes de 20/11)", () => {
    const estoque = [{ chassi: "A", data_entrada: ENTRADA }];
    assert.deepEqual(escolherVendasFantasma(estoque, [{ chassi: "A", data_venda: "2026-11-20T02:00:00Z" }]), []);
  });

  it("sem data (entrada ou venda) cai no comportamento antigo: apaga", () => {
    const estoque = [
      { chassi: "A", data_entrada: null },
      { chassi: "B", data_entrada: ENTRADA },
    ];
    const vendas = [
      { chassi: "A", data_venda: "2026-01-01T03:00:00Z" },
      { chassi: "B", data_venda: null },
    ];
    assert.deepEqual(escolherVendasFantasma(estoque, vendas).sort(), ["A", "B"]);
  });

  it("chassi que não está no estoque nunca é apagado; espaços no chassi são ignorados", () => {
    const estoque = [{ chassi: " A ", data_entrada: ENTRADA }];
    const vendas = [
      { chassi: "A", data_venda: "2026-12-01T03:00:00Z" },
      { chassi: "Z", data_venda: "2026-12-01T03:00:00Z" },
    ];
    assert.deepEqual(escolherVendasFantasma(estoque, vendas), ["A"]);
  });
});

const ESTADO_VAZIO: EstadoFiltrosTela = {
  filtroLoja: "all", filtroMarca: "all", filtroCor: "all", filtroComb: "all", filtroSituacao: "all", filtroPatio: "all",
  filtroClasse: "all", filtroFipe: "all", filtroCautelar: "all", filtroFlag: "all", filtroRepasse: "all", filtroReservado: "all",
  anoMin: "", anoMax: "", kmMin: "", kmMax: "", precoMin: "", precoMax: "", diasMin: "", diasMax: "",
  idadeMin: "", idadeMax: "", margemMin: "", margemMax: "", dataEntradaDe: "", dataEntradaAte: "", search: "",
};

describe("filtro Consignado do Estoque", () => {
  const apoio = { anoRef: 2026 };
  const cons = veiculo({ chassi: "C1", consignado: true });
  const prop = veiculo({ chassi: "P1", consignado: false });

  it("Todos / Só consignados / Sem consignados", () => {
    const passa = (filtroConsignado: "all" | "sim" | "nao") =>
      [cons, prop].filter((v) => passaFiltrosEstoque(v, filtrosDaTela({ ...ESTADO_VAZIO, filtroConsignado }), apoio)).map((v) => v.chassi);
    assert.deepEqual(passa("all"), ["C1", "P1"]);
    assert.deepEqual(passa("sim"), ["C1"]);
    assert.deepEqual(passa("nao"), ["P1"]);
  });

  it("estado sem o campo (outras telas/cérebro) = sem filtro", () => {
    assert.equal(filtrosDaTela(ESTADO_VAZIO).consignado, null);
  });

  it("relatório salvo avisa que o filtro Consignado não vai junto", () => {
    assert.ok(filtroSalvoDaTela({ ...ESTADO_VAZIO, filtroConsignado: "sim" }).naoSalvos.includes("Consignado"));
    assert.ok(!filtroSalvoDaTela(ESTADO_VAZIO).naoSalvos.includes("Consignado"));
  });

  it("relatório da mesa descreve o filtro", () => {
    const d = descreverFiltros({
      filtros: filtrosDaTela({ ...ESTADO_VAZIO, filtroConsignado: "sim" }),
      status: "all",
      lojaNome: null,
      prioridadeFord: false,
    });
    assert.deepEqual(d.extras.find((e) => e.rotulo === "Consignado"), { rotulo: "Consignado", valor: "Só consignados" });
  });
});

describe("resumirConsignados (faixa do Estoque)", () => {
  const lista = [
    veiculo({ chassi: "1", cod_empresa: 2, consignado: true, valor_aquisicao: 100000, patio: "AEROPORTO" }),
    veiculo({ chassi: "2", cod_empresa: 2, consignado: true, valor_aquisicao: 50000.5, patio: "PREPARAÇÃO" }),
    veiculo({ chassi: "3", cod_empresa: 6, consignado: true, valor_aquisicao: null, patio: "CG VU" }),
    veiculo({ chassi: "4", cod_empresa: 2, consignado: false, valor_aquisicao: 999999 }),
  ];

  it("todas as lojas: quantidade, valor (custo dos cards) e real/preparação", () => {
    assert.deepEqual(resumirConsignados(lista, null), { qt: 3, rs: 150000.5, realQt: 2, prepQt: 1 });
  });

  it("respeita o filtro de loja", () => {
    assert.deepEqual(resumirConsignados(lista, 2), { qt: 2, rs: 150000.5, realQt: 1, prepQt: 1 });
    assert.deepEqual(resumirConsignados(lista, 99), { qt: 0, rs: 0, realQt: 0, prepQt: 0 });
  });
});
