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
  avisoConsignadosSumiram,
} from "../scripts/sync-nbs/sync-veiculos";
import { mapearVeiculo } from "../scripts/sync-nbs/mapear-veiculo";
import {
  chaveVendaNbs,
  escolherVendasFantasma,
  removerVendasFantasma,
  vendasAnterioresAEntrada,
} from "../scripts/sync-nbs/gravar";
import { confirmarVendasNoNbs } from "../scripts/sync-nbs/sync-vendas";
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
  it("toda linha leva a chave consignado (boolean), true ou false", () => {
    assert.equal(veiculoToRow(veiculo({ consignado: true }), 1).consignado, true);
    const propria = veiculoToRow(veiculo(), 1);
    assert.equal("consignado" in propria, true);
    assert.equal(propria.consignado, false);
  });

  it("lote misto (consignado + próprio) tem conjuntos de chaves idênticos (postgrest ?columns=)", () => {
    const lote = [
      veiculoToRow(veiculo({ chassi: "C1", consignado: true }), 1),
      veiculoToRow(veiculo({ chassi: "P1", consignado: false }), 1),
      veiculoToRow(veiculo({ chassi: "P2" }), 1),
    ];
    const chaves = lote.map((l) => Object.keys(l).sort().join(","));
    assert.equal(new Set(chaves).size, 1);
    for (const l of lote) assert.equal(typeof l.consignado, "boolean");
  });

  it("volta do banco; linha sem a coluna (antes da 065) = false", () => {
    const base = { ...veiculoToRow(veiculo(), 7), snapshot_id: 7 } as unknown as VeiculoRow;
    assert.equal(veiculoFromRow({ ...base, consignado: true }).consignado, true);
    const { consignado: _sem, ...semColuna } = base;
    void _sem;
    assert.equal(veiculoFromRow(semColuna as VeiculoRow).consignado, false);
  });
});

describe("escolherVendasFantasma — reentrada × venda desfeita", () => {
  const ENTRADA = new Date("2026-11-20T03:00:00Z"); // 20/11/2026 00:00 em Brasília
  const NENHUMA = new Set<string>();

  it("preserva venda de reentrada (anterior à entrada) que o NBS reconfirma", () => {
    const estoque = [
      { chassi: "LJXCU3BB6THF16858", data_entrada: ENTRADA },
      { chassi: "WV1DA42H2PA013464", data_entrada: ENTRADA },
    ];
    const vendas = [
      { chassi: "LJXCU3BB6THF16858", data_venda: "2026-08-15T03:00:00+00:00" },
      { chassi: "WV1DA42H2PA013464", data_venda: "2026-11-19T03:00:00+00:00" },
    ];
    const nbs = new Set(["LJXCU3BB6THF16858|2026-08-15", "WV1DA42H2PA013464|2026-11-19"]);
    assert.deepEqual(escolherVendasFantasma(estoque, vendas, nbs), []);
  });

  it("venda desfeita escapa NÃO: anterior à entrada, mas o NBS não tem mais essa venda → apaga", () => {
    // NBS desfaz a venda na MESMA linha (DATA_VENDA vazia); mesmo que a DATA_ENTRADA mude, não reconfirma.
    const estoque = [{ chassi: "A", data_entrada: ENTRADA }];
    const vendas = [{ chassi: "A", data_venda: "2026-11-10T03:00:00Z" }];
    assert.deepEqual(escolherVendasFantasma(estoque, vendas, NENHUMA), ["A"]);
  });

  it("NBS com venda do mesmo chassi em OUTRO dia não salva a gravada", () => {
    const estoque = [{ chassi: "A", data_entrada: ENTRADA }];
    const vendas = [{ chassi: "A", data_venda: "2026-11-10T03:00:00Z" }];
    assert.deepEqual(escolherVendasFantasma(estoque, vendas, new Set(["A|2026-11-09"])), ["A"]);
  });

  it("apaga venda no dia da entrada ou depois, mesmo reconfirmada", () => {
    const estoque = [
      { chassi: "A", data_entrada: ENTRADA },
      { chassi: "B", data_entrada: ENTRADA },
    ];
    const vendas = [
      { chassi: "A", data_venda: "2026-11-20T03:00:00+00:00" }, // mesmo dia
      { chassi: "B", data_venda: "2026-12-01T03:00:00+00:00" },
    ];
    const nbs = new Set(["A|2026-11-20", "B|2026-12-01"]);
    assert.deepEqual(escolherVendasFantasma(estoque, vendas, nbs).sort(), ["A", "B"]);
  });

  it("compara pelo DIA em Brasília (23h de 19/11 BRT é antes de 20/11)", () => {
    const estoque = [{ chassi: "A", data_entrada: ENTRADA }];
    const vendas = [{ chassi: "A", data_venda: "2026-11-20T02:00:00Z" }];
    assert.deepEqual(escolherVendasFantasma(estoque, vendas, new Set(["A|2026-11-19"])), []);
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
    assert.deepEqual(escolherVendasFantasma(estoque, vendas, new Set(["A|2026-01-01"])).sort(), ["A", "B"]);
  });

  it("chassi que não está no estoque nunca é apagado; espaços no chassi são ignorados", () => {
    const estoque = [{ chassi: " A ", data_entrada: ENTRADA }];
    const vendas = [
      { chassi: "A", data_venda: "2026-12-01T03:00:00Z" },
      { chassi: "Z", data_venda: "2026-12-01T03:00:00Z" },
    ];
    assert.deepEqual(escolherVendasFantasma(estoque, vendas, NENHUMA), ["A"]);
  });

  it("vendasAnterioresAEntrada: só os candidatos a reconfirmar no NBS", () => {
    const estoque = [
      { chassi: "A", data_entrada: ENTRADA },
      { chassi: "B", data_entrada: ENTRADA },
      { chassi: "C", data_entrada: null },
    ];
    const vendas = [
      { chassi: "A", data_venda: "2026-11-01T03:00:00Z" },
      { chassi: "B", data_venda: "2026-11-25T03:00:00Z" },
      { chassi: "C", data_venda: "2026-11-01T03:00:00Z" },
      { chassi: "Z", data_venda: "2026-11-01T03:00:00Z" },
    ];
    assert.deepEqual(vendasAnterioresAEntrada(estoque, vendas), ["A"]);
  });

  it("chaveVendaNbs: Date do Oracle e timestamptz do Supabase dão a mesma chave", () => {
    assert.equal(chaveVendaNbs(" A ", new Date("2026-10-08T03:00:00Z")), "A|2026-10-08");
    assert.equal(chaveVendaNbs("A", "2026-10-08T03:00:00+00:00"), "A|2026-10-08");
    assert.equal(chaveVendaNbs("A", null), null);
  });
});

describe("removerVendasFantasma — só reconfirma no NBS os candidatos", () => {
  const ENTRADA = new Date("2026-11-20T03:00:00Z");

  function sbFalso(linhas: { chassi: string; data_venda: string | null }[]) {
    const apagados: string[][] = [];
    const sb = {
      from: () => ({
        select: () => ({ in: async (_c: string, lote: string[]) => ({ data: linhas.filter((l) => lote.includes(l.chassi)), error: null }) }),
        delete: () => ({
          in: async (_c: string, chassis: string[]) => {
            apagados.push(chassis);
            return { error: null, count: chassis.length };
          },
        }),
      }),
    };
    return { sb: sb as unknown as Parameters<typeof removerVendasFantasma>[0], apagados };
  }

  it("preserva reentrada confirmada e apaga a desfeita", async () => {
    const { sb, apagados } = sbFalso([
      { chassi: "REENTROU", data_venda: "2026-10-08T03:00:00+00:00" },
      { chassi: "DESFEITA", data_venda: "2026-11-25T03:00:00+00:00" },
    ]);
    const perguntados: string[][] = [];
    const r = await removerVendasFantasma(
      sb,
      [
        { chassi: "REENTROU", data_entrada: ENTRADA },
        { chassi: "DESFEITA", data_entrada: ENTRADA },
      ],
      async (chassis) => {
        perguntados.push(chassis);
        return new Set(["REENTROU|2026-10-08"]);
      },
    );
    assert.deepEqual(perguntados, [["REENTROU"]]);
    assert.deepEqual(apagados, [["DESFEITA"]]);
    assert.deepEqual(r, { removidos: 1, preservadas: 1, falhaNbs: null });
  });

  it("NBS fora do ar: pula a limpeza inteira (nada apagado) e devolve o motivo, sem lançar", async () => {
    const { sb, apagados } = sbFalso([
      { chassi: "REENTROU", data_venda: "2026-10-08T03:00:00+00:00" },
      { chassi: "DESFEITA", data_venda: "2026-11-25T03:00:00+00:00" },
    ]);
    const r = await removerVendasFantasma(
      sb,
      [
        { chassi: "REENTROU", data_entrada: ENTRADA },
        { chassi: "DESFEITA", data_entrada: ENTRADA },
      ],
      async () => {
        throw new Error("ORA-12170: TNS connect timeout");
      },
    );
    assert.deepEqual(apagados, []);
    assert.deepEqual(r, { removidos: 0, preservadas: 0, falhaNbs: "ORA-12170: TNS connect timeout" });
  });

  it("sem candidato, não consulta o NBS", async () => {
    const { sb } = sbFalso([{ chassi: "A", data_venda: "2026-12-01T03:00:00Z" }]);
    let consultou = false;
    await removerVendasFantasma(sb, [{ chassi: "A", data_entrada: ENTRADA }], async () => {
      consultou = true;
      return new Set();
    });
    assert.equal(consultou, false);
  });
});

describe("confirmarVendasNoNbs (Oracle falso)", () => {
  it("devolve chassi+dia de Brasília de cada linha vendida, com binds por chassi e lotes de 500", async () => {
    const chamadas: { sql: string; binds: Record<string, string> }[] = [];
    const conn = {
      execute: async (sql: string, binds: Record<string, string>) => {
        chamadas.push({ sql, binds });
        if (chamadas.length > 1) return { rows: [] };
        return {
          rows: [
            { CHASSI_COMPLETO: "LJXCU3BB6THF16858", DATA_VENDA: new Date("2026-10-08T03:00:00Z") },
            // 23h de 19/07 em Brasília: a chave é do dia 19, não do 20 (UTC)
            { CHASSI_COMPLETO: "WV1DA42H2PA013464 ", DATA_VENDA: new Date("2026-07-20T02:00:00Z") },
          ],
        };
      },
    } as unknown as Parameters<typeof confirmarVendasNoNbs>[0];
    const chassis = ["LJXCU3BB6THF16858", "WV1DA42H2PA013464", ...Array.from({ length: 499 }, (_, i) => `X${i}`)];
    const r = await confirmarVendasNoNbs(conn, chassis);
    assert.deepEqual([...r].sort(), ["LJXCU3BB6THF16858|2026-10-08", "WV1DA42H2PA013464|2026-07-19"]);
    assert.equal(chamadas.length, 2);
    assert.equal(Object.keys(chamadas[0].binds).length, 500);
    assert.equal(chamadas[0].binds.c0, "LJXCU3BB6THF16858");
    assert.match(chamadas[0].sql, /^SELECT v\.CHASSI_COMPLETO, v\.DATA_VENDA FROM NBS\.VEICULOS v/);
    assert.match(chamadas[0].sql, /CHASSI_COMPLETO IN \(:c0,:c1,/);
    assert.match(chamadas[0].sql, /v\.DATA_VENDA IS NOT NULL/);
  });
});

describe("avisoConsignadosSumiram", () => {
  it("avisa quando o NBS traz 0 e o estado tem consignados no estoque", () => {
    assert.match(avisoConsignadosSumiram(0, 36) ?? "", /0 consignados.*36 consignado/);
  });
  it("calado quando vieram consignados, quando o estado não tem, ou quando não deu pra contar", () => {
    assert.equal(avisoConsignadosSumiram(12, 36), null);
    assert.equal(avisoConsignadosSumiram(0, 0), null);
    assert.equal(avisoConsignadosSumiram(0, null), null);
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
