/**
 * `passaFiltrosEstoque` + `filtrosDaTela` (src/lib/inventory/filtros-estoque.ts): a regra dos
 * filtros da tela de Estoque, extraída de `useVeiculosTable` para o cérebro usar a mesma.
 *
 * Garante que a extração NÃO mudou o comportamento da tela: compara, combinação a combinação,
 * com a cópia literal do filtro inline que existia em `useVeiculosTable` antes da extração.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  diaBrt,
  diaIsoOuNull,
  filtrosDaTela,
  periodoEntradaInvertido,
  passaFiltrosEstoque,
  rotuloPeriodoEntrada,
  type ApoioFiltrosEstoque,
  type EstadoFiltrosTela,
} from "@/lib/inventory/filtros-estoque";
import type { VeiculoParsed } from "@/lib/parsers/tipos-nbs";
import type { Canal, Classe } from "@/lib/pricing/classificacao";
import type { StatusCautelar } from "@/lib/inventory/cautelar-tipos";
import { calcularDesvioFipe } from "@/lib/fipe/confianca";
import { ehPraRepasse } from "@/lib/analytics/carros-pra-repassar";
import { estaReservado } from "@/lib/inventory/reservado";
import { placaCasa } from "@/lib/utils/placa";

const ANO_REF = new Date().getFullYear();

function veiculo(i: number, over: Partial<VeiculoParsed> = {}): VeiculoParsed {
  return {
    cod_empresa: [2, 5, 12][i % 3],
    chassi: `CH${String(i).padStart(6, "0")}`,
    placa: i % 4 === 0 ? `ABC-${1000 + i}` : `ABC${1000 + i}`,
    marca: [null, "Ford Autos", "Jeep", "Ford Caminhao"][i % 4],
    modelo: ["RANGER XLT", "COMPASS", "KA SE", "CARGO"][i % 4],
    ano_fabricacao: i % 7 === 0 ? null : 2010 + (i % 15),
    ano_modelo: i % 9 === 0 ? null : 2011 + (i % 15),
    cor_externa: i % 5 === 0 ? null : ["PRETO", "BRANCO", "PRATA"][i % 3],
    combustivel: i % 6 === 0 ? null : ["FLEX", "DIESEL"][i % 2],
    km: i % 8 === 0 ? null : (i * 7919) % 160000,
    patio: [" AEROPORTO ", "AEROPORTO", "PREPARAÇÃO", "CIAASA"][i % 4],
    descricao_situacao: i % 10 === 0 ? null : ["DISPONIVEL", "EM NEGOCIAÇÃO"][i % 2],
    preco_venda: i % 11 === 0 ? null : i % 13 === 0 ? 0 : 50000 + ((i * 3571) % 200000) + 0.5,
    valor_aquisicao: 40000 + i * 100,
    custo_total: i % 12 === 0 ? null : 45000 + ((i * 2713) % 180000),
    dias_patio: i % 14 === 0 ? null : (i * 17) % 220,
    data_entrada: null,
    vendedor_recebeu: null,
    cod_proposta: i % 3 === 0 ? `P${i}` : null,
    valoriza: 0,
    ...over,
  } as VeiculoParsed;
}

const VEICULOS = Array.from({ length: 160 }, (_, i) => veiculo(i));
const CLASSES: Classe[] = ["A", "B", "C", "D", "E"];
const classifMap = new Map<string, { classe: Classe; canal: Canal }>(
  VEICULOS.filter((_, i) => i % 17 !== 0).map((v, i) => [v.chassi, { classe: CLASSES[i % 5], canal: i % 5 < 2 ? "showroom" : "repasse" }]),
);
const cautelares: Record<string, StatusCautelar> = Object.fromEntries(
  VEICULOS.filter((_, i) => i % 4 === 1).map((v, i) => [v.chassi, (["aprovado", "com_restricao", "reprovado"] as const)[i % 3]]),
);
const flags: Record<string, { em_promocao: boolean; brinde_acessorios: boolean }> = Object.fromEntries(
  VEICULOS.filter((_, i) => i % 3 === 2).map((v, i) => [v.chassi, { em_promocao: i % 2 === 0, brinde_acessorios: i % 3 === 0 }]),
);
const fipe = new Map<string, number>(VEICULOS.filter((_, i) => i % 5 !== 3).map((v, i) => [v.chassi, 60000 + i * 1500]));

const APOIO: ApoioFiltrosEstoque = {
  anoRef: ANO_REF,
  classificacao: (v) => classifMap.get(v.chassi),
  cautelares,
  flags,
  precoFipe: (c) => fipe.get(c) ?? null,
};

const VAZIO: EstadoFiltrosTela = {
  filtroLoja: "all", filtroMarca: "all", filtroCor: "all", filtroComb: "all", filtroSituacao: "all", filtroPatio: "all",
  filtroClasse: "all", filtroFipe: "all", filtroCautelar: "all", filtroFlag: "all", filtroRepasse: "all", filtroReservado: "all",
  anoMin: "", anoMax: "", kmMin: "", kmMax: "", precoMin: "", precoMax: "", diasMin: "", diasMax: "",
  idadeMin: "", idadeMax: "", margemMin: "", margemMax: "", dataEntradaDe: "", dataEntradaAte: "", search: "",
};

/** Cópia LITERAL do filtro inline de `useVeiculosTable` antes da extração (sem o modo prioridade). */
function referencia(e: EstadoFiltrosTela): VeiculoParsed[] {
  const num = (s: string): number | null => {
    const n = Number(s);
    return s.trim() === "" || !Number.isFinite(n) ? null : n;
  };
  const { filtroLoja, filtroMarca, filtroCor, filtroComb, filtroSituacao, filtroPatio, filtroClasse, filtroFipe,
    filtroCautelar, filtroFlag, filtroRepasse, filtroReservado, search } = e;
  const aMin = num(e.anoMin), aMax = num(e.anoMax);
  const kMin = num(e.kmMin), kMax = num(e.kmMax);
  const pMin = num(e.precoMin), pMax = num(e.precoMax);
  const dMin = num(e.diasMin), dMax = num(e.diasMax);
  const idMin = num(e.idadeMin), idMax = num(e.idadeMax);
  const mgMin = num(e.margemMin), mgMax = num(e.margemMax);
  const anoRef = ANO_REF;
  return VEICULOS.filter((v) => {
    if (filtroLoja !== "all" && String(v.cod_empresa) !== filtroLoja) return false;
    if (filtroMarca !== "all" && v.marca !== filtroMarca) return false;
    if (filtroCor !== "all" && v.cor_externa !== filtroCor) return false;
    if (filtroComb !== "all" && v.combustivel !== filtroComb) return false;
    if (filtroSituacao !== "all" && v.descricao_situacao !== filtroSituacao) return false;
    if (filtroPatio !== "all" && v.patio.trim() !== filtroPatio) return false;
    if (filtroClasse !== "all") {
      const c = classifMap.get(v.chassi);
      if (!c) return false;
      if (filtroClasse === "showroom" || filtroClasse === "repasse") {
        if (c.canal !== filtroClasse) return false;
      } else {
        if (c.classe !== filtroClasse) return false;
      }
    }
    if (filtroCautelar !== "all") {
      const c = cautelares[v.chassi] ?? null;
      if (filtroCautelar === "sem") {
        if (c !== null) return false;
      } else if (c !== filtroCautelar) {
        return false;
      }
    }
    if (filtroFlag !== "all") {
      const f = flags[v.chassi];
      if (filtroFlag === "promocao" && !f?.em_promocao) return false;
      if (filtroFlag === "brinde" && !f?.brinde_acessorios) return false;
      if (filtroFlag === "qualquer" && !(f?.em_promocao || f?.brinde_acessorios)) return false;
    }
    if (filtroFipe !== "all") {
      const precoConfiavel = fipe.get(v.chassi) ?? null;
      const desv = calcularDesvioFipe(v.preco_venda, precoConfiavel);
      if (filtroFipe === "sem") {
        if (precoConfiavel != null) return false;
      } else if (!desv) {
        return false;
      } else if (filtroFipe === "acima" && desv.pct <= 0) {
        return false;
      } else if (filtroFipe === "abaixo" && desv.pct >= 0) {
        return false;
      }
    }
    if (aMin !== null && (v.ano_modelo ?? -Infinity) < aMin) return false;
    if (aMax !== null && (v.ano_modelo ?? Infinity) > aMax) return false;
    if (kMin !== null && (v.km ?? -Infinity) < kMin) return false;
    if (kMax !== null && (v.km ?? Infinity) > kMax) return false;
    if (pMin !== null && (v.preco_venda ?? -Infinity) < pMin) return false;
    if (pMax !== null && (v.preco_venda ?? Infinity) > pMax) return false;
    if (dMin !== null && (v.dias_patio ?? -Infinity) < dMin) return false;
    if (dMax !== null && (v.dias_patio ?? Infinity) > dMax) return false;
    if (filtroRepasse !== "all") {
      const ehRepasse = ehPraRepasse(v);
      if (filtroRepasse === "sim" && !ehRepasse) return false;
      if (filtroRepasse === "nao" && ehRepasse) return false;
    }
    if (filtroReservado !== "all") {
      const reservado = estaReservado(v);
      if (filtroReservado === "sim" && !reservado) return false;
      if (filtroReservado === "nao" && reservado) return false;
    }
    if (idMin !== null || idMax !== null) {
      const anoVeic = v.ano_fabricacao ?? v.ano_modelo;
      if (anoVeic == null || anoVeic <= 0) {
        return false;
      }
      const idade = anoRef - anoVeic;
      if (idMin !== null && idade < idMin) return false;
      if (idMax !== null && idade > idMax) return false;
    }
    if (mgMin !== null || mgMax !== null) {
      if (v.preco_venda == null || v.custo_total == null || v.preco_venda <= 0) {
        return false;
      }
      const margemPct = ((v.preco_venda - v.custo_total) / v.preco_venda) * 100;
      if (mgMin !== null && margemPct < mgMin) return false;
      if (mgMax !== null && margemPct > mgMax) return false;
    }
    if (search) {
      const q = search.toLowerCase();
      const hay = `${v.placa} ${v.chassi} ${v.modelo} ${v.marca ?? ""}`.toLowerCase();
      if (!hay.includes(q) && !placaCasa(v.placa, search)) return false;
    }
    return true;
  });
}

const nova = (e: EstadoFiltrosTela) => VEICULOS.filter((v) => passaFiltrosEstoque(v, filtrosDaTela(e), APOIO));

/** Variações por filtro (cada uma testada sozinha e combinada com as demais em pares). */
const VARIACOES: Partial<EstadoFiltrosTela>[] = [
  {},
  { filtroLoja: "2" }, { filtroLoja: "12" }, { filtroLoja: "99" },
  { filtroMarca: "Ford Autos" }, { filtroMarca: "Jeep" },
  { filtroCor: "PRETO" }, { filtroComb: "DIESEL" }, { filtroSituacao: "EM NEGOCIAÇÃO" },
  { filtroPatio: "AEROPORTO" }, { filtroPatio: "PREPARAÇÃO" },
  { filtroClasse: "A" }, { filtroClasse: "E" }, { filtroClasse: "showroom" }, { filtroClasse: "repasse" },
  { filtroFipe: "acima" }, { filtroFipe: "abaixo" }, { filtroFipe: "sem" },
  { filtroCautelar: "aprovado" }, { filtroCautelar: "reprovado" }, { filtroCautelar: "sem" },
  { filtroFlag: "promocao" }, { filtroFlag: "brinde" }, { filtroFlag: "qualquer" },
  { filtroRepasse: "sim" }, { filtroRepasse: "nao" }, { filtroReservado: "sim" }, { filtroReservado: "nao" },
  { anoMin: "2015" }, { anoMax: "2018" }, { anoMin: "2014", anoMax: "2020" },
  { kmMin: "50000" }, { kmMax: "100000" }, { precoMin: "100000.5" }, { precoMax: "150000" },
  { diasMin: "60" }, { diasMax: "30" }, { diasMin: "abc" }, { diasMin: "  " },
  { idadeMin: "5" }, { idadeMax: "3" }, { margemMin: "0" }, { margemMax: "-5" }, { margemMin: "10", margemMax: "40" },
  { search: "ranger" }, { search: "ABC1004" }, { search: "abc-1005" }, { search: "ford" },
];

describe("filtros-estoque: extração sem mudar a tela", () => {
  it("cada filtro sozinho dá exatamente o mesmo resultado do filtro inline antigo", () => {
    for (const v of VARIACOES) {
      const e = { ...VAZIO, ...v };
      assert.deepEqual(nova(e).map((x) => x.chassi), referencia(e).map((x) => x.chassi), JSON.stringify(v));
    }
  });

  it("pares de filtros combinados dão o mesmo resultado", () => {
    let naoVazios = 0;
    for (const a of VARIACOES) {
      for (const b of VARIACOES) {
        const e = { ...VAZIO, ...a, ...b };
        const r = referencia(e).map((x) => x.chassi);
        if (r.length > 0) naoVazios++;
        assert.deepEqual(nova(e).map((x) => x.chassi), r, JSON.stringify([a, b]));
      }
    }
    assert.ok(naoVazios > VARIACOES.length * 10, "as combinações não são todas vazias");
  });

  it("sem filtro, passa tudo", () => {
    assert.equal(nova(VAZIO).length, VEICULOS.length);
  });

  it("listas aceitam mais de um valor (uso do cérebro: \"Ford\" → Ford Autos + Ford Caminhao)", () => {
    const r = VEICULOS.filter((v) => passaFiltrosEstoque(v, { marcas: ["Ford Autos", "Ford Caminhao"], patios: ["AEROPORTO"] }, APOIO));
    assert.ok(r.length > 0);
    assert.ok(r.every((v) => (v.marca === "Ford Autos" || v.marca === "Ford Caminhao") && v.patio.trim() === "AEROPORTO"));
    assert.equal(
      r.length,
      VEICULOS.filter((v) => (v.marca === "Ford Autos" || v.marca === "Ford Caminhao") && v.patio.trim() === "AEROPORTO").length,
    );
  });
});

describe("filtros-estoque: data de entrada (De/Até)", () => {
  // Instantes em UTC; BRT = UTC−3 (sem horário de verão desde 2019).
  const carros = [
    veiculo(1, { chassi: "E30NOV", data_entrada: new Date("2026-11-30T15:00:00Z") }),
    veiculo(2, { chassi: "E01DEZ0H", data_entrada: new Date("2026-12-01T03:00:00Z") }), // 01/12 00:00 BRT
    veiculo(3, { chassi: "E30NOV23H", data_entrada: new Date("2026-12-01T02:30:00Z") }), // 30/11 23:30 BRT
    veiculo(4, { chassi: "E04DEZ", data_entrada: new Date("2026-12-04T12:00:00Z") }),
    veiculo(5, { chassi: "E07DEZ23H30", data_entrada: new Date("2026-12-08T02:30:00Z") }), // 07/12 23:30 BRT
    veiculo(6, { chassi: "E08DEZ", data_entrada: new Date("2026-12-08T03:00:00Z") }), // 08/12 00:00 BRT
    veiculo(7, { chassi: "SEMDATA", data_entrada: null }),
  ];
  const chassis = (de: string, ate: string) =>
    carros.filter((v) => passaFiltrosEstoque(v, filtrosDaTela({ ...VAZIO, dataEntradaDe: de, dataEntradaAte: ate }), APOIO)).map((v) => v.chassi);

  it("limites inclusivos, pelo dia em America/Sao_Paulo", () => {
    assert.deepEqual(chassis("2026-12-01", "2026-12-07"), ["E01DEZ0H", "E04DEZ", "E07DEZ23H30"]);
  });

  it("entrada às 23h30 de 07/12 (BRT) entra no 'até 07/12' e sai do 'de 08/12'", () => {
    assert.equal(diaBrt(new Date("2026-12-08T02:30:00Z")), "2026-12-07");
    assert.ok(chassis("", "2026-12-07").includes("E07DEZ23H30"));
    assert.ok(!chassis("2026-12-08", "").includes("E07DEZ23H30"));
  });

  it("só 'De'", () => {
    assert.deepEqual(chassis("2026-12-04", ""), ["E04DEZ", "E07DEZ23H30", "E08DEZ"]);
  });

  it("só 'Até'", () => {
    assert.deepEqual(chassis("", "2026-11-30"), ["E30NOV", "E30NOV23H"]);
  });

  it("carro sem data de entrada sai quando há limite e fica quando não há", () => {
    assert.ok(!chassis("2000-01-01", "").includes("SEMDATA"));
    assert.ok(!chassis("", "2100-12-31").includes("SEMDATA"));
    assert.equal(chassis("", "").length, carros.length);
  });

  it("data inválida ou vazia = sem filtro", () => {
    assert.equal(chassis("2026-13-45", "abc").length, carros.length);
    assert.equal(chassis("  ", "").length, carros.length);
  });

  it("aceita data_entrada como string ISO (estado reidratado)", () => {
    const v = veiculo(8, { data_entrada: "2026-12-08T02:30:00Z" as unknown as Date });
    assert.ok(passaFiltrosEstoque(v, { dataEntradaAte: "2026-12-07" }, APOIO));
  });

  it("rótulo da linha de meta", () => {
    assert.equal(rotuloPeriodoEntrada("2026-12-01", "2026-12-07"), "01/12/2026 a 07/12/2026");
    assert.equal(rotuloPeriodoEntrada("2026-12-01", ""), "a partir de 01/12/2026");
    assert.equal(rotuloPeriodoEntrada("", "2026-12-07"), "até 07/12/2026");
    assert.equal(rotuloPeriodoEntrada("", ""), null);
  });
});

describe("filtros-estoque: diaBrt independe do TZ do processo (rodar com TZ=UTC e TZ=America/Sao_Paulo)", () => {
  it("date puro 'YYYY-MM-DD' é o próprio dia (não vira meia-noite UTC = dia anterior)", () => {
    assert.equal(diaBrt("2026-12-01"), "2026-12-01");
    assert.equal(diaBrt(" 2026-12-07 "), "2026-12-07");
    assert.equal(diaBrt("2026-02-30"), null);
    const v = veiculo(9, { data_entrada: "2026-12-01" as unknown as Date });
    assert.ok(passaFiltrosEstoque(v, { dataEntradaDe: "2026-12-01", dataEntradaAte: "2026-12-01" }, APOIO));
  });

  it("timestamp sem fuso é horário de Brasília", () => {
    assert.equal(diaBrt("2026-12-07T23:30:00"), "2026-12-07");
    assert.equal(diaBrt("2026-12-07 23:30"), "2026-12-07");
    assert.equal(diaBrt("2026-12-08T00:00:00.000"), "2026-12-08");
  });

  it("instante com fuso (Date, Z, offset) é convertido para Brasília", () => {
    assert.equal(diaBrt("2026-12-08T02:30:00Z"), "2026-12-07");
    assert.equal(diaBrt("2026-12-08T02:30:00+00:00"), "2026-12-07");
    assert.equal(diaBrt("2026-12-07T23:30:00-03:00"), "2026-12-07");
    assert.equal(diaBrt(new Date("2026-12-08T03:00:00Z")), "2026-12-08");
    assert.equal(diaBrt("lixo"), null);
  });

  it("diaIsoOuNull aceita unknown e só devolve dia válido", () => {
    assert.equal(diaIsoOuNull(20261201), null);
    assert.equal(diaIsoOuNull(null), null);
    assert.equal(diaIsoOuNull({}), null);
    assert.equal(diaIsoOuNull("2026-12-01"), "2026-12-01");
  });

  it("periodoEntradaInvertido: só com as duas datas válidas e De > Até", () => {
    assert.equal(periodoEntradaInvertido("2026-12-07", "2026-12-01"), true);
    assert.equal(periodoEntradaInvertido("2026-12-07", "2026-12-07"), false);
    assert.equal(periodoEntradaInvertido("2026-12-28", "2027-01-03"), false);
    assert.equal(periodoEntradaInvertido("2026-12-07", ""), false);
  });
});
