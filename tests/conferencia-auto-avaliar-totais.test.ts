/**
 * Conferência Auto Avaliar — cards do topo com Listagem + Veículos Disponíveis (17/12/2026):
 * somam anunciados (Em oferta) e cadastrados sem anúncio, cada placa uma vez.
 * Fixtures 100% sintéticas (placas e dados inventados).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { AnuncioLido, VeiculoDisponivelAA } from "@/lib/auto-avaliar/anuncios/tipos";
import {
  agruparPorPlaca,
  entradasDosAnuncios,
  montarVisaoAA,
  resumoDosCadastrados,
  somarResumoComDisponiveis,
  type VeiculoEstoqueAA,
  type VendaNbsAA,
} from "@/lib/conferencia-auto-avaliar/anuncios";
import { classificarConferencia, type ResumoConferencia, type VendaRefConferencia } from "@/lib/conferencia-auto-avaliar/classificar";
import { placaOutroFormato } from "@/lib/utils/placa";

const AGORA = new Date("2026-12-16T17:20:00.000Z");

function anuncio(over: Partial<AnuncioLido> & { numero: number; placa_norm: string }): AnuncioLido {
  return {
    anunciante: "NAVESA - GO/MATRIZ",
    placa_raw: over.placa_norm,
    veiculo_descricao: null,
    marca: null,
    modelo: null,
    versao: null,
    ano_fabricacao: null,
    km: null,
    cor: null,
    situacao: "em_oferta",
    situacao_texto: "Em Oferta",
    inclusao: "2026-12-10T12:00:00.000Z",
    inicio: null,
    validade: "2026-12-16T21:00:00.000Z",
    dias_no_auto_avaliar: 10,
    compra: null,
    minimo: 100000,
    compre_por: 110000,
    fipe: null,
    web: null,
    aav: null,
    qtd_ofertas: 0,
    maior_oferta: null,
    visualizacoes: 3,
    lojas_que_visualizaram: 1,
    na_listagem: true,
    nos_resultados: true,
    ...over,
  };
}

function disponivel(over: Partial<VeiculoDisponivelAA> & { placa_norm: string }): VeiculoDisponivelAA {
  return {
    id_veiculo: 1,
    loja: "NAVESA - GO/MATRIZ",
    placa_raw: over.placa_norm,
    marca: "MARCA X",
    modelo: "MODELO Y",
    versao: null,
    ano: 2022,
    km: 10000,
    data_cadastro: "2026-11-01T03:00:00.000Z",
    status: "ativo",
    status_texto: "Ativo",
    minimo: null,
    compre_por: null,
    fipe: null,
    web: null,
    aav: null,
    dias_no_auto_avaliar: 5,
    visualizacoes: 0,
    qtd_ofertas: 0,
    qtd_anuncios: 0,
    origem: null,
    ...over,
  };
}

function veiculo(placa_norm: string): VeiculoEstoqueAA {
  return {
    placa_norm,
    placa_raw: placa_norm,
    cod_empresa: 2,
    patio: "PATIO TESTE",
    data_entrada: "2026-10-01",
    marca: "MARCA X",
    modelo: "MODELO Y",
    ano_modelo: 2022,
  };
}

const venda = (data_venda: string | null): VendaRefConferencia => ({ valor_venda: 1, data_venda, cliente_nome: null, vendedor_nome: null });

/**
 * Anunciados (Em oferta): TST1A01 vendido, TST1A02 em estoque, TST1A03 não encontrado.
 * Um Suspenso (TST1A04) não entra na conferência dos cards (só Em oferta).
 * Disponíveis: em estoque (2, um pelo outro formato), vendido (2), venda antiga → não encontrado,
 * não encontrado, placa repetida, placa que também está Em oferta (fica fora) e linha sem placa.
 */
function cenario() {
  const anuncios = [
    anuncio({ numero: 1, placa_norm: "TST1A01" }),
    anuncio({ numero: 2, placa_norm: "TST1A02" }),
    anuncio({ numero: 3, placa_norm: "TST1A03" }),
    anuncio({ numero: 4, placa_norm: "TST1A04", situacao: "suspenso", situacao_texto: "Suspenso" }),
  ];
  const mercosul = "DSP2B02";
  const antiga = placaOutroFormato(mercosul);
  assert.ok(antiga);
  const disponiveis = [
    disponivel({ placa_norm: "DSP2B01" }), // em estoque
    disponivel({ placa_norm: mercosul }), // em estoque pela placa antiga
    disponivel({ placa_norm: "DSP2B03" }), // vendido
    disponivel({ placa_norm: "DSP2B04", status: "pendente", status_texto: "Pendente" }), // vendido, sem data
    disponivel({ placa_norm: "DSP2B05" }), // venda anterior ao cadastro → não encontrado
    disponivel({ placa_norm: "DSP2B06" }), // não encontrado
    disponivel({ placa_norm: "DSP2B01" }), // repetida: conta uma vez
    disponivel({ placa_norm: "TST1A01" }), // também Em oferta: conta só nos anunciados
    disponivel({ placa_norm: "" }), // sem placa: não encontrado, conta sozinha
  ];
  const estoque = ["TST1A02", "DSP2B01", antiga].map(veiculo);
  const estoquePorPlaca = new Map(estoque.map((v) => [v.placa_norm, v]));
  const vendasNbs = new Map<string, VendaNbsAA>([
    ["TST1A01", { data_venda: "2026-12-12" }],
    ["DSP2B03", { data_venda: "2026-12-01" }],
    ["DSP2B04", { data_venda: null }],
    ["DSP2B05", { data_venda: "2026-10-15" }],
  ]);
  const visao = montarVisaoAA(anuncios, { situacoes_presentes: ["em_oferta", "suspenso"] }, AGORA, { estoque, estoquePorPlaca, vendas: vendasNbs }, undefined, undefined, {
    veiculos: disponiveis,
    total_rodape: disponiveis.length,
    temAnuncios: true,
  });
  // Os cards de sempre: classificarConferencia nas placas Em oferta.
  const vendaPorPlaca = new Map([["TST1A01", venda("2026-12-12")]]);
  const anunciados = classificarConferencia(
    entradasDosAnuncios(agruparPorPlaca(anuncios)),
    vendaPorPlaca,
    new Set(estoque.map((v) => v.placa_norm)),
  ).resumo;
  assert.ok(visao.disponiveis);
  return { visao, linhasQuadro: visao.disponiveis.linhasQuadro, anunciados };
}

const invariante = (r: ResumoConferencia) => assert.equal(r.em_estoque + r.vendidos + r.nao_encontrados, r.total);

describe("cards do topo com Veículos Disponíveis", () => {
  it("anunciados = só as placas Em oferta, pela conferência de sempre", () => {
    const { anunciados } = cenario();
    assert.deepEqual(anunciados, { total: 3, vendidos: 1, em_estoque: 1, nao_encontrados: 1 });
  });

  it("cadastrados: regras da seção Disponíveis, cada placa uma vez, sem as Em oferta", () => {
    const { linhasQuadro } = cenario();
    const r = resumoDosCadastrados(linhasQuadro);
    assert.deepEqual(r, { total: 7, vendidos: 2, em_estoque: 2, nao_encontrados: 3 });
    invariante(r);
  });

  it("vendidos dos cadastrados batem com a lista 'Vendido no NBS e ainda cadastrado'", () => {
    const { visao, linhasQuadro } = cenario();
    const d = visao.disponiveis!;
    assert.equal(d.vendidosCadastrados.length, resumoDosCadastrados(linhasQuadro).vendidos);
    // A placa Em oferta vendida (TST1A01) fica só na lista dos anunciados.
    assert.ok(!d.vendidosCadastrados.some((i) => i.disponivel.placa_norm === "TST1A01"));
  });

  it("placa vendida repetida nos Disponíveis (mesmo formato e antigo ↔ Mercosul) conta uma vez no card e na lista", () => {
    const m = "VND4D01";
    const a = placaOutroFormato(m)!;
    const visao = montarVisaoAA([], { situacoes_presentes: [] }, AGORA, {
      estoque: [],
      estoquePorPlaca: new Map(),
      vendas: new Map<string, VendaNbsAA>([[m, { data_venda: "2026-12-01" }]]),
    }, undefined, undefined, {
      veiculos: [disponivel({ placa_norm: m }), disponivel({ placa_norm: m }), disponivel({ placa_norm: a })],
      total_rodape: 3,
      temAnuncios: false,
    });
    const d = visao.disponiveis!;
    assert.deepEqual(resumoDosCadastrados(d.linhasQuadro), { total: 1, vendidos: 1, em_estoque: 0, nao_encontrados: 0 });
    assert.equal(d.vendidosCadastrados.length, 1);
    assert.equal(d.vendidosCadastrados[0].disponivel.placa_norm, m);
  });

  it("soma os dois grupos e mantém a quebra", () => {
    const { linhasQuadro, anunciados } = cenario();
    const s = somarResumoComDisponiveis(anunciados, linhasQuadro);
    assert.deepEqual(s.anunciados, anunciados);
    assert.deepEqual(s.cadastrados, { total: 7, vendidos: 2, em_estoque: 2, nao_encontrados: 3 });
    assert.deepEqual(s.total, { total: 10, vendidos: 3, em_estoque: 3, nao_encontrados: 4 });
    invariante(s.total);
  });

  it("sem Disponíveis no quadro, a soma é igual aos anunciados", () => {
    const anunciados: ResumoConferencia = { total: 4, vendidos: 1, em_estoque: 2, nao_encontrados: 1 };
    const s = somarResumoComDisponiveis(anunciados, []);
    assert.deepEqual(s.total, anunciados);
    assert.deepEqual(s.cadastrados, { total: 0, vendidos: 0, em_estoque: 0, nao_encontrados: 0 });
  });

  it("placa nos dois formatos dentro dos Disponíveis conta uma vez", () => {
    const m = "DSP3C01";
    const a = placaOutroFormato(m)!;
    const visao = montarVisaoAA([], { situacoes_presentes: [] }, AGORA, { estoque: [], estoquePorPlaca: new Map(), vendas: new Map() }, undefined, undefined, {
      veiculos: [disponivel({ placa_norm: m }), disponivel({ placa_norm: a })],
      total_rodape: 2,
      temAnuncios: false,
    });
    assert.deepEqual(resumoDosCadastrados(visao.disponiveis!.linhasQuadro), { total: 1, vendidos: 0, em_estoque: 0, nao_encontrados: 1 });
  });
});
