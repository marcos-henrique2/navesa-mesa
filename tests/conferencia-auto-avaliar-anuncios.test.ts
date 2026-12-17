/**
 * Story 2.3a — exportações novas do Auto Avaliar na Conferência (parser + núcleo puro).
 * Fixtures 100% sintéticas (`tests/fixtures/anuncios-aa-sinteticos.ts`).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import {
  dataHoraSaoPaulo,
  identificarArquivoAA,
  mensagemErroAnuncios,
  parseAnunciosAutoAvaliar,
  lerArquivoAnuncios,
  juntarAnuncios,
  carimboDoNome,
  MAX_LINHAS_ANUNCIOS,
  type AnunciosParseOk,
} from "@/lib/parsers/auto-avaliar-anuncios-xlsx";
import {
  agruparPorPlaca,
  alertasDaPlaca,
  cruzarForaDeOferta,
  cruzarVendidosNoAA,
  diasUteisEntre,
  ehPreparacao,
  entradasDosAnuncios,
  exportacaoSemSaidas,
  exportacaoSoEmOferta,
  montarVisaoAA,
  naoAnunciados,
  quadroPresencaNoSistema,
  saidaDaOferta,
  visualizacoesNaJanela,
  type PlacaAA,
  type VeiculoEstoqueAA,
  type VendaNbsAA,
} from "@/lib/conferencia-auto-avaliar/anuncios";
import { classificarConferencia, type VendaRefConferencia } from "@/lib/conferencia-auto-avaliar/classificar";
import { verificarCompra } from "@/lib/conferencia-auto-avaliar/verificar-compra";
import { mapeamentoDoAnunciante } from "@/lib/auto-avaliar/anunciantes";
import { acumularLoteVendas, TETO_RESPOSTA, LOTE_VENDAS } from "@/lib/conferencia-auto-avaliar/cruzamentos-queries";
import type { AnuncioLido } from "@/lib/auto-avaliar/anuncios/tipos";
import {
  AGORA,
  CAB_LISTAGEM,
  CENARIO,
  PARTICIPANTE_FALSO,
  planilhaListagem,
  planilhaResultados,
  type AnuncioSintetico,
} from "./fixtures/anuncios-aa-sinteticos";

function lerCenario(cenario: AnuncioSintetico[] = CENARIO): AnunciosParseOk {
  const r = parseAnunciosAutoAvaliar([
    { nome: "Resultados Gerenciais 1797446088954.xlsx", bytes: planilhaResultados(cenario) },
    { nome: "Listagem de Anúncios 1797445835626.xlsx", bytes: planilhaListagem(cenario) },
  ]);
  assert.ok(r.ok, "parse deveria passar");
  return r;
}

function placa(placas: PlacaAA[], p: string): PlacaAA {
  const x = placas.find((y) => y.placa_norm === p);
  assert.ok(x, `placa ${p} não encontrada`);
  return x;
}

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
    inclusao: "2026-12-16T12:00:00.000Z",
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

function veiculo(over: Partial<VeiculoEstoqueAA> & { placa_norm: string }): VeiculoEstoqueAA {
  return {
    placa_raw: over.placa_norm,
    cod_empresa: 2,
    patio: "AEROPORTO",
    data_entrada: "2026-11-06T03:00:00+00:00",
    marca: "FORD",
    modelo: "RANGER",
    ano_modelo: 2022,
    ...over,
  };
}

// ─── Parser (CA5–CA10) ───────────────────────────────────────────────────────

describe("parser das exportações novas", () => {
  it("identifica pelo cabeçalho: Listagem, Resultados, .xls antigo (CA6)", () => {
    assert.equal(identificarArquivoAA(planilhaListagem(CENARIO)), "listagem");
    assert.equal(identificarArquivoAA(planilhaResultados(CENARIO)), "resultados");
    assert.equal(identificarArquivoAA(new TextEncoder().encode("<table><tr><td>Loja</td></tr></table>")), "xls_antigo");
  });

  it("junta Anúncio = ID da Avaliação, uma linha por anúncio (CA5)", () => {
    const r = lerCenario();
    assert.equal(r.anuncios.length, CENARIO.length);
    assert.equal(r.meta.falta, null);
    const a = r.anuncios.find((x) => x.numero === 1100);
    assert.ok(a);
    assert.equal(a.anunciante, "NAVESA - GO/MATRIZ");
    assert.equal(a.situacao, "em_oferta");
    assert.equal(a.minimo, 95000);
    assert.equal(a.compre_por, 110000);
    assert.equal(a.compra, 90000);
    assert.equal(a.aav, 95000.5);
    assert.equal(a.web, null);
    assert.equal(a.qtd_ofertas, 2);
    assert.equal(a.maior_oferta, 76000);
    assert.equal(a.visualizacoes, 5);
    assert.equal(a.marca, "MARCA");
    assert.equal(a.km, 45000);
    assert.equal(a.dias_no_auto_avaliar, 120);
    assert.ok(a.na_listagem && a.nos_resultados);
  });

  it("descarta 'Participantes que visualizaram' na leitura (CA9)", () => {
    const r = lerCenario();
    assert.ok(!JSON.stringify(r).includes("LOJISTA FICTICIO"));
    assert.ok(!JSON.stringify(r).includes(PARTICIPANTE_FALSO));
    assert.ok(!Object.keys(r.anuncios[0]).some((k) => k.includes("particip")));
  });

  it("0 e vazio viram ausência nos valores; Qtde Ofertas 0 é zero real (CA7)", () => {
    const r = lerCenario();
    assert.equal(r.anuncios.find((a) => a.numero === 1105)?.compre_por, null);
    assert.equal(r.anuncios.find((a) => a.numero === 1106)?.compre_por, null);
    assert.equal(r.anuncios.find((a) => a.numero === 1104)?.qtd_ofertas, 0);
  });

  it("datas no fuso de São Paulo, nos dois formatos (CA7)", () => {
    assert.equal(dataHoraSaoPaulo("16/12/2026 12:09"), "2026-12-16T15:09:00.000Z");
    assert.equal(dataHoraSaoPaulo("17/12/2026", "9:00:00"), "2026-12-17T12:00:00.000Z");
    assert.equal(dataHoraSaoPaulo("32/12/2026 10:00"), null);
    const r = lerCenario();
    const a = r.anuncios.find((x) => x.numero === 1109);
    assert.equal(a?.validade, "2026-12-17T12:00:00.000Z");
  });

  it("situação sem caixa; loja sem o sufixo ' (Goiania/GO)' (CA7)", () => {
    const so = parseAnunciosAutoAvaliar([{ nome: "r.xlsx", bytes: planilhaResultados(CENARIO) }]);
    assert.ok(so.ok);
    assert.equal(so.anuncios.find((a) => a.numero === 1100)?.situacao, "em_oferta");
    assert.equal(so.anuncios.find((a) => a.numero === 1109)?.anunciante, "NAVESA - GO/GWM");
  });

  it("anúncio sem par no outro arquivo fica com campos vazios e gera aviso (E2)", () => {
    const r = lerCenario();
    const a = r.anuncios.find((x) => x.numero === 1107);
    assert.ok(a && a.na_listagem && !a.nos_resultados);
    assert.equal(a.visualizacoes, null);
    assert.ok(r.meta.avisos.some((x) => x.includes("só na Listagem")));
  });

  it("coluna obrigatória ausente → erro tipado com o nome (CA6)", () => {
    const cab = CAB_LISTAGEM.map((c) => (c === "Mínimo" ? "Minimo Errado" : c));
    const r = parseAnunciosAutoAvaliar([{ nome: "l.xlsx", bytes: planilhaListagem(CENARIO, cab) }]);
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.equal(r.erro.codigo, "COLUNA_OBRIGATORIA_AUSENTE");
    assert.equal(r.erro.coluna, "Mínimo");
    assert.match(mensagemErroAnuncios(r.erro), /Mínimo/);
  });

  it("colunas pelo nome, não pela posição (CA6)", () => {
    const ws = XLSX.utils.aoa_to_sheet([
      ["Placa", "Status", "Anunciante", "Anúncio", "Dias em Estoque", "Inclusão", "Validade", "Compra", "Compre Por", "Mínimo"],
      ["XYZ1A23", "Em Oferta", "NAVESA - GO/MATRIZ", "77", "5", "16/12/2026 09:00", "16/12/2026 18:00", "1.00", "200000", "150000.00"],
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "A");
    const bytes = new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
    const r = parseAnunciosAutoAvaliar([{ nome: "l.xlsx", bytes }]);
    assert.ok(r.ok);
    assert.equal(r.anuncios[0].numero, 77);
    assert.equal(r.anuncios[0].minimo, 150000);
    assert.equal(r.anuncios[0].compre_por, 200000);
  });

  it("acima do teto de linhas → ARQUIVO_GRANDE_DEMAIS (CA7)", () => {
    const base = CENARIO[2];
    const muitos = Array.from({ length: MAX_LINHAS_ANUNCIOS + 1 }, (_, i) => ({ ...base, numero: i + 1, placa: `AAA${String(i).padStart(4, "0")}` }));
    const r = parseAnunciosAutoAvaliar([{ nome: "l.xlsx", bytes: planilhaListagem(muitos) }]);
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.erro.codigo, "ARQUIVO_GRANDE_DEMAIS");
  });

  it("só um dos arquivos → parcial, dizendo qual falta (CA10, E10)", () => {
    const r = parseAnunciosAutoAvaliar([{ nome: "l.xlsx", bytes: planilhaListagem(CENARIO) }]);
    assert.ok(r.ok);
    assert.equal(r.meta.falta, "resultados");
    const duas = parseAnunciosAutoAvaliar([
      { nome: "l1.xlsx", bytes: planilhaListagem(CENARIO) },
      { nome: "l2.xlsx", bytes: planilhaListagem(CENARIO) },
    ]);
    assert.ok(duas.ok);
    assert.equal(duas.meta.falta, "resultados");
  });

  it("arquivo .xlsx que não é exportação do Auto Avaliar → ARQUIVO_DESCONHECIDO", () => {
    const ws = XLSX.utils.aoa_to_sheet([["Foo", "Bar"], ["1", "2"]]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "A");
    const bytes = new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
    const r = parseAnunciosAutoAvaliar([{ nome: "x.xlsx", bytes }]);
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.erro.codigo, "ARQUIVO_DESCONHECIDO");
  });

  it("carimbo do nome do arquivo vira a hora da exportação", () => {
    assert.equal(carimboDoNome("Listagem de Anúncios 1797445835626.xlsx"), new Date(1797445835626).toISOString());
    assert.equal(carimboDoNome("sem-carimbo.xlsx"), null);
    assert.equal(lerCenario().meta.gerado_em, new Date(1797446088954).toISOString());
  });
});

// ─── Agrupamento e equivalência (CA8, CA34, E1) ──────────────────────────────

describe("agrupamento por placa e equivalência", () => {
  it("estado atual = anúncio mais recente; desempate pelo maior número (E1)", () => {
    const placas = agruparPorPlaca([
      anuncio({ numero: 10, placa_norm: "AAA1A11", situacao: "suspenso" }),
      anuncio({ numero: 11, placa_norm: "AAA1A11", situacao: "em_oferta" }),
    ]);
    assert.equal(placas[0].atual.numero, 11);
    assert.equal(placas[0].republicacoes, 1);
  });

  it("universo = placas cujo anúncio mais recente está Em oferta, de todas as lojas (CA8)", () => {
    const placas = agruparPorPlaca(lerCenario().anuncios);
    const entradas = entradasDosAnuncios(placas);
    assert.deepEqual(
      entradas.map((e) => e.placa_norm).sort(),
      ["GWM1K11", "TST1A11", "TST5E55", "TST6F66", "TST7G77", "TST8H88", "TST9J99"],
    );
    assert.equal(entradas.find((e) => e.placa_norm === "GWM1K11")?.loja, "NAVESA - GO/GWM");
    // Alimenta o classificarConferencia de sempre, sem mudança.
    const r = classificarConferencia(entradas, new Map<string, VendaRefConferencia>(), new Set(["TST1A11"]));
    assert.equal(r.resumo.total, 7);
    assert.equal(r.resumo.em_estoque, 1);
  });

  it("mudanças de preço entre anúncios consecutivos (CA33/CA34)", () => {
    const p = placa(agruparPorPlaca(lerCenario().anuncios), "TST1A11");
    assert.equal(p.republicacoes, 2);
    assert.equal(p.transicoes.length, 1);
    assert.deepEqual(p.transicoes[0].minimo, { de: 100000, para: 95000 });
    assert.equal(p.transicoes[0].compre_por, null);
    assert.equal(p.transicoes[0].para_numero, 1100);
  });

  it("exportação só com Em oferta é detectada (CA12)", () => {
    assert.equal(exportacaoSoEmOferta({ situacoes_presentes: ["em_oferta"] }), true);
    assert.equal(exportacaoSoEmOferta({ situacoes_presentes: ["em_oferta", "suspenso"] }), false);
  });
});

// ─── Alertas (CA20–CA25, CA48) ───────────────────────────────────────────────

describe("alertas de desempenho", () => {
  const placas = agruparPorPlaca(lerCenario().anuncios);
  const chaves = (p: string) => alertasDaPlaca(placa(placas, p), AGORA).map((a) => a.chave);

  it("Compre por 0 ou vazio → 'Anúncio sem Compre por', nunca 'Mínimo acima' (CA48, CA22)", () => {
    for (const p of ["TST6F66", "TST7G77"]) {
      assert.ok(chaves(p).includes("sem_compre_por"), p);
      assert.ok(!chaves(p).includes("minimo_acima"), p);
    }
  });

  it("Mínimo > Compre por com Compre por > 0 → vermelho (CA22)", () => {
    assert.ok(chaves("TST5E55").includes("minimo_acima"));
    assert.ok(!chaves("TST5E55").includes("sem_compre_por"));
  });

  it("oferta abaixo do Mínimo com %; atingiu → positivo (CA23)", () => {
    const a = alertasDaPlaca(placa(placas, "TST1A11"), AGORA).find((x) => x.chave === "oferta_abaixo");
    assert.equal(a?.texto, "Oferta a 80% do Mínimo");
    const p = agruparPorPlaca([anuncio({ numero: 1, placa_norm: "AAA1A11", maior_oferta: 100000, minimo: 100000 })])[0];
    assert.ok(alertasDaPlaca(p, AGORA).some((x) => x.chave === "oferta_atingiu"));
  });

  it("> 90 dias: fronteira 90 × 91 (CA21)", () => {
    const de = (d: number) => agruparPorPlaca([anuncio({ numero: 1, placa_norm: "AAA1A11", dias_no_auto_avaliar: d })])[0];
    assert.ok(!alertasDaPlaca(de(90), AGORA).some((a) => a.chave === "mais_90_dias"));
    assert.ok(alertasDaPlaca(de(91), AGORA).some((a) => a.chave === "mais_90_dias"));
  });

  it("sem visualização na janela de 7 dias, nunca pelo anúncio do dia sozinho (CA20)", () => {
    assert.ok(chaves("TST9J99").includes("sem_visualizacao"));
    assert.ok(!chaves("TST1A11").includes("sem_visualizacao"));
    const soHoje = agruparPorPlaca([anuncio({ numero: 1, placa_norm: "AAA1A11", visualizacoes: 0 })])[0];
    assert.ok(!alertasDaPlaca(soHoje, AGORA).some((a) => a.chave === "sem_visualizacao"));
  });

  it("sem os Resultados, visualização não é calculada (CA10)", () => {
    const p = agruparPorPlaca([anuncio({ numero: 1, placa_norm: "AAA1A11", visualizacoes: null })])[0];
    assert.equal(visualizacoesNaJanela(p, AGORA, 7), null);
  });

  it("Pendente / Esperando aprovação → selo com há quanto tempo (CA24)", () => {
    const p = agruparPorPlaca([
      anuncio({ numero: 1, placa_norm: "AAA1A11", situacao: "esperando_aprovacao", inclusao: "2026-12-16T14:20:00.000Z" }),
    ])[0];
    const a = alertasDaPlaca(p, AGORA).find((x) => x.chave === "aguardando_aprovacao");
    assert.equal(a?.texto, "Aguardando aprovação no Auto Avaliar há 3 h");
  });

  it("nenhum alerta usa a validade (CA25)", () => {
    const base = anuncio({ numero: 1, placa_norm: "AAA1A11" });
    const a = alertasDaPlaca(agruparPorPlaca([base])[0], AGORA);
    const b = alertasDaPlaca(agruparPorPlaca([{ ...base, validade: "2026-12-16T17:21:00.000Z" }])[0], AGORA);
    const c = alertasDaPlaca(agruparPorPlaca([{ ...base, validade: null }])[0], AGORA);
    assert.deepEqual(a, b);
    assert.deepEqual(a, c);
  });
});

// ─── Saída da oferta e cruzamentos (CA26–CA32) ───────────────────────────────

describe("Fora de oferta e cruzamentos com o NBS", () => {
  it("dias úteis: sexta → segunda = 1; mesmo dia = 0", () => {
    assert.equal(diasUteisEntre("2026-12-11", "2026-12-14"), 1);
    assert.equal(diasUteisEntre("2026-12-16", "2026-12-16"), 0);
    assert.equal(diasUteisEntre("2026-12-10", "2026-12-16"), 4);
  });

  it("carência exata: 2 dias úteis ainda aguarda; 3 já é Fora de oferta (CA26)", () => {
    const comValidade = (v: string) =>
      agruparPorPlaca([anuncio({ numero: 1, placa_norm: "AAA1A11", situacao: "suspenso", inclusao: v, validade: v })])[0];
    assert.equal(saidaDaOferta(comValidade("2026-12-14T21:00:00.000Z"), AGORA)?.tipo, "aguardando_republicacao");
    assert.equal(saidaDaOferta(comValidade("2026-12-11T21:00:00.000Z"), AGORA)?.tipo, "fora_de_oferta");
    assert.equal(saidaDaOferta(agruparPorPlaca([anuncio({ numero: 1, placa_norm: "AAA1A11" })])[0], AGORA), null);
  });

  it("Fora de oferta × estoque por Loja, sem Preparação; venda no NBS (CA27)", () => {
    const placas = agruparPorPlaca(lerCenario().anuncios);
    const estoque = new Map<string, VeiculoEstoqueAA>([["TST3C33", veiculo({ placa_norm: "TST3C33" })]]);
    const { fora, carencia } = cruzarForaDeOferta(placas, AGORA, estoque, new Map());
    assert.deepEqual(fora.map((f) => f.placa.placa_norm), ["TST3C33"]);
    assert.equal(fora[0].estado, "republicar");
    assert.deepEqual(carencia.map((f) => f.placa.placa_norm), ["TST4D44"]);

    const outraLoja = cruzarForaDeOferta(placas, AGORA, new Map([["TST3C33", veiculo({ placa_norm: "TST3C33", cod_empresa: 86 })]]), new Map());
    assert.equal(outraLoja.fora[0].estado, "estoque_outra_loja");
    const prep = cruzarForaDeOferta(placas, AGORA, new Map([["TST3C33", veiculo({ placa_norm: "TST3C33", patio: "PREPARAÇÃO" })]]), new Map());
    assert.equal(prep.fora[0].estado, "preparacao");
    const vendido = cruzarForaDeOferta(placas, AGORA, estoque, new Map<string, VendaNbsAA>([["TST3C33", { data_venda: "2026-12-12" }]]));
    assert.equal(vendido.fora[0].estado, "vendido_nbs");
    const semEstoque = cruzarForaDeOferta(placas, AGORA, new Map(), new Map());
    assert.equal(semEstoque.fora[0].estado, "fora_do_estoque");
  });

  it("anunciante sem mapa → cruzamento por Loja pulado (CA30)", () => {
    const p = agruparPorPlaca([
      anuncio({ numero: 1, placa_norm: "AAA1A11", anunciante: "OUTRA LOJA", situacao: "suspenso", validade: "2026-12-01T21:00:00.000Z" }),
    ]);
    const r = cruzarForaDeOferta(p, AGORA, new Map([["AAA1A11", veiculo({ placa_norm: "AAA1A11" })]]), new Map());
    assert.equal(r.fora[0].estado, "sem_mapa");
  });

  it("mapa Anunciante → Loja comparado sem caixa e sem o sufixo de cidade (CA30)", () => {
    assert.deepEqual(mapeamentoDoAnunciante("navesa - go/gwm (Goiania/GO)")?.cod_empresas, [86]);
    assert.deepEqual(mapeamentoDoAnunciante("NAVESA - GO/MATRIZ")?.cod_empresas, [2]);
    assert.equal(mapeamentoDoAnunciante("NAVESA - GO/AP DE GOIÂNIA"), null);
  });

  it("Vendido no Auto Avaliar × venda no NBS, amarelo só depois da carência (CA28)", () => {
    const placas = agruparPorPlaca(lerCenario().anuncios);
    const sem = cruzarVendidosNoAA(placas, AGORA, new Map());
    assert.equal(sem.length, 1);
    assert.equal(sem[0].venda, null);
    assert.equal(sem[0].atrasado, false); // vendido ontem
    const com = cruzarVendidosNoAA(placas, AGORA, new Map([["TST2B22", { data_venda: "2026-12-15" }]]));
    assert.equal(com[0].venda?.data_venda, "2026-12-15");
    const velho = agruparPorPlaca([anuncio({ numero: 1, placa_norm: "AAA1A11", situacao: "vendido", validade: "2026-12-01T21:00:00.000Z" })]);
    assert.equal(cruzarVendidosNoAA(velho, AGORA, new Map())[0].atrasado, true);
  });

  it("No estoque e não anunciado: Aeroporto sem anúncio entra; Preparação, outra Loja e Suspenso não (CA32)", () => {
    const anuncios = lerCenario().anuncios;
    const comAnuncio = new Set(agruparPorPlaca(anuncios).map((p) => p.placa_norm));
    const estoque = [
      veiculo({ placa_norm: "NOV1A11", data_entrada: "2026-11-06T03:00:00+00:00" }),
      veiculo({ placa_norm: "NOV2B22", data_entrada: "2026-12-10T03:00:00+00:00" }),
      veiculo({ placa_norm: "NOV3C33", patio: "PREPARAÇÃO" }),
      veiculo({ placa_norm: "NOV4D44", cod_empresa: 86 }),
      veiculo({ placa_norm: "TST3C33" }), // tem anúncio Suspenso → é Fora de oferta, não "não anunciado"
    ];
    const r = naoAnunciados(estoque, comAnuncio, AGORA);
    assert.deepEqual(r.map((n) => n.veiculo.placa_norm), ["NOV1A11", "NOV2B22"]);
    assert.equal(r[0].dias_desde_entrada, 40);
    assert.equal(r[1].dias_desde_entrada, 6);
  });

  it("Preparação segue a regra canônica do sistema (classificarPatio) (L1)", () => {
    assert.equal(ehPreparacao("PREPARAÇÃO"), true);
    assert.equal(ehPreparacao(" PREPARAÇÃO "), true);
    assert.equal(ehPreparacao("AEROPORTO"), false);
    assert.equal(ehPreparacao(null), false);
  });

  it("montarVisaoAA: exportação só Em oferta deixa os grupos vazios (CA12)", () => {
    const soEmOferta = CENARIO.filter((a) => a.status === "Em Oferta");
    const r = lerCenario(soEmOferta);
    const nbs = { estoque: [veiculo({ placa_norm: "NOV1A11" })], estoquePorPlaca: new Map(), vendas: new Map() };
    const v = montarVisaoAA(r.anuncios, r.meta, AGORA, nbs);
    assert.equal(v.soEmOferta, true);
    assert.equal(v.fora.length, 0);
    assert.equal(v.naoAnunciados.length, 0);
    const completa = lerCenario();
    const v2 = montarVisaoAA(completa.anuncios, completa.meta, AGORA, nbs);
    assert.equal(v2.naoAnunciados.length, 1);
    assert.deepEqual(v2.anunciantesSemMapa, []);
  });
});

// ─── CA49 ────────────────────────────────────────────────────────────────────

describe("verificação de Compra × custo (CA49)", () => {
  it("conta iguais ao centavo, dentro de ±1%, fora e sem par; lista as maiores divergências", () => {
    const placas = agruparPorPlaca([
      anuncio({ numero: 1, placa_norm: "AAA0001", compra: 100000 }),
      anuncio({ numero: 2, placa_norm: "AAA0002", compra: 100500 }),
      anuncio({ numero: 3, placa_norm: "AAA0003", compra: 80000 }),
      anuncio({ numero: 4, placa_norm: "AAA0004", compra: 50000 }),
      anuncio({ numero: 5, placa_norm: "AAA0005", compra: null }),
    ]);
    const r = verificarCompra(
      placas,
      "valor_aquisicao",
      new Map<string, number | null>([
        ["AAA0001", 100000],
        ["AAA0002", 100000],
        ["AAA0003", 100000],
        ["AAA0004", null],
      ]),
    );
    assert.equal(r.placas_com_compra, 4);
    assert.equal(r.comparadas, 3);
    assert.equal(r.sem_par, 1);
    assert.equal(r.iguais_centavo, 1);
    assert.equal(r.dentro_1pct, 1);
    assert.equal(r.fora_1pct, 1);
    assert.equal(r.maiores[0].placa, "AAA0003");
    assert.equal(r.maiores[0].diferenca, -20000);
  });
});

// ─── Correções da QA (M1, M2, L2, L4, L5) ────────────────────────────────────

describe("correções da QA", () => {
  it("M1/CA27: venda anterior à entrada do carro no estoque não vira 'vendido no NBS'", () => {
    const placas = agruparPorPlaca(lerCenario().anuncios);
    const estoque = new Map([["TST3C33", veiculo({ placa_norm: "TST3C33", data_entrada: "2026-11-06T03:00:00+00:00" })]]);
    const antiga = cruzarForaDeOferta(placas, AGORA, estoque, new Map([["TST3C33", { data_venda: "2025-03-10" }]]));
    assert.equal(antiga.fora[0].estado, "republicar");
    assert.equal(antiga.fora[0].venda, null);
    const mesmoDia = cruzarForaDeOferta(placas, AGORA, estoque, new Map([["TST3C33", { data_venda: "2026-11-06" }]]));
    assert.equal(mesmoDia.fora[0].estado, "vendido_nbs");
  });

  it("M1/CA28: venda anterior ao 1º anúncio da placa na janela é ignorada", () => {
    const placas = agruparPorPlaca([
      anuncio({ numero: 1, placa_norm: "AAA1A11", situacao: "suspenso", inclusao: "2026-12-05T12:00:00.000Z", validade: "2026-12-08T21:00:00.000Z" }),
      anuncio({ numero: 2, placa_norm: "AAA1A11", situacao: "vendido", inclusao: "2026-12-10T12:00:00.000Z", validade: "2026-12-15T21:00:00.000Z" }),
    ]);
    const antiga = cruzarVendidosNoAA(placas, AGORA, new Map([["AAA1A11", { data_venda: "2026-11-20" }]]));
    assert.equal(antiga[0].venda, null);
    const valida = cruzarVendidosNoAA(placas, AGORA, new Map([["AAA1A11", { data_venda: "2026-12-07" }]]));
    assert.equal(valida[0].venda?.data_venda, "2026-12-07");
  });

  it("M2: ler cada arquivo e juntar depois = ler os dois juntos; a parte guardada não tem bytes", () => {
    const l = lerArquivoAnuncios({ nome: "Listagem de Anúncios 1797445835626.xlsx", bytes: planilhaListagem(CENARIO) });
    const r = lerArquivoAnuncios({ nome: "Resultados Gerenciais 1797446088954.xlsx", bytes: planilhaResultados(CENARIO) });
    assert.ok(l.ok && r.ok);
    assert.equal(l.parte.tipo, "listagem");
    assert.ok(!("bytes" in l.parte));
    const soListagem = juntarAnuncios([l.parte]);
    assert.equal(soListagem.meta.falta, "resultados");
    // "Adicionar o que falta": a parte guardada + a nova.
    const completo = juntarAnuncios([l.parte, r.parte]);
    const direto = lerCenario();
    assert.deepEqual(completo.anuncios, direto.anuncios);
    assert.equal(completo.meta.falta, null);
    assert.deepEqual(completo.meta.arquivos, direto.meta.arquivos);
  });

  it("M2: arquivo ruim na leitura individual devolve erro, sem lançar", () => {
    const x = lerArquivoAnuncios({ nome: "x.xlsx", bytes: new TextEncoder().encode("não é planilha") });
    assert.equal(x.ok, false);
  });

  it("L2/CA20: o anúncio atual sempre conta na janela, mesmo incluído antes dela ou sem data", () => {
    const antigo = agruparPorPlaca([anuncio({ numero: 1, placa_norm: "AAA1A11", inclusao: "2026-11-01T12:00:00.000Z", visualizacoes: 5 })])[0];
    assert.equal(visualizacoesNaJanela(antigo, AGORA, 7), 5);
    const semData = agruparPorPlaca([anuncio({ numero: 1, placa_norm: "AAA1A11", inclusao: null, visualizacoes: 4 })])[0];
    assert.equal(visualizacoesNaJanela(semData, AGORA, 7), 4);
    const comVelho = agruparPorPlaca([
      anuncio({ numero: 1, placa_norm: "AAA1A11", inclusao: "2026-11-01T12:00:00.000Z", visualizacoes: 9 }),
      anuncio({ numero: 2, placa_norm: "AAA1A11", inclusao: "2026-12-15T12:00:00.000Z", visualizacoes: 2 }),
    ])[0];
    assert.equal(visualizacoesNaJanela(comVelho, AGORA, 7), 2); // anúncio antigo, não atual, fica fora
  });

  it("L4: lote de vendas no teto de linhas interrompe em vez de concluir incompleto", () => {
    assert.ok(LOTE_VENDAS <= 200);
    const map = new Map();
    acumularLoteVendas(map, [
      { placa: "AAA-1A11", data_venda: "2026-12-01T00:00:00" },
      { placa: "AAA1A11", data_venda: "2026-12-10T00:00:00" },
    ]);
    assert.deepEqual(map.get("AAA1A11"), { data_venda: "2026-12-10" });
    const cheio = Array.from({ length: TETO_RESPOSTA }, () => ({ placa: "BBB1B11", data_venda: "2026-12-01" }));
    assert.throws(() => acumularLoteVendas(new Map(), cheio), /limite de linhas/);
  });

  it("L5: exportação sem Suspenso nem Vendido sempre avisa", () => {
    assert.equal(exportacaoSemSaidas({ situacoes_presentes: ["em_oferta", "inativo"] }), true);
    assert.equal(exportacaoSemSaidas({ situacoes_presentes: ["em_oferta", "suspenso"] }), false);
    assert.equal(exportacaoSemSaidas({ situacoes_presentes: ["vendido"] }), false);
    const semSaidas = lerCenario(CENARIO.filter((a) => a.status !== "Suspenso" && a.status !== "Vendido"));
    const nbs = { estoque: [], estoquePorPlaca: new Map(), vendas: new Map() };
    assert.equal(montarVisaoAA(semSaidas.anuncios, semSaidas.meta, AGORA, nbs).semSaidas, true);
    const completa = lerCenario();
    assert.equal(montarVisaoAA(completa.anuncios, completa.meta, AGORA, nbs).semSaidas, false);
  });
});

// ─── Visão geral por placa: está no sistema? (pedido de 17/12/2026) ──────────

describe("quadro Situação no AA × No sistema", () => {
  const placas = agruparPorPlaca([
    // Em oferta, no estoque de outra Loja e em Preparação: conta como "no sistema" do mesmo jeito.
    anuncio({ numero: 1, placa_norm: "AAA1A11", situacao: "em_oferta" }),
    anuncio({ numero: 2, placa_norm: "BBB2B22", situacao: "em_oferta" }),
    anuncio({ numero: 3, placa_norm: "CCC3C33", situacao: "em_oferta", inclusao: "2026-12-10T12:00:00.000Z" }),
    // Republicada: o anúncio mais recente (Suspenso) define a linha; conta uma vez só.
    anuncio({ numero: 4, placa_norm: "DDD4D44", situacao: "em_oferta", inclusao: "2026-12-10T12:00:00.000Z" }),
    anuncio({ numero: 5, placa_norm: "DDD4D44", situacao: "suspenso", inclusao: "2026-12-15T12:00:00.000Z" }),
    anuncio({ numero: 6, placa_norm: "EEE5E55", situacao: "suspenso", inclusao: "2026-12-05T12:00:00.000Z" }),
    anuncio({ numero: 7, placa_norm: "FFF6F66", situacao: "vendido", inclusao: "2026-12-05T12:00:00.000Z" }),
    anuncio({ numero: 8, placa_norm: "GGG7G77", situacao: "vendido", inclusao: "2026-12-05T12:00:00.000Z" }),
    anuncio({ numero: 9, placa_norm: "HHH8H88", situacao: "inativo" }),
  ]);
  const estoque = new Map<string, VeiculoEstoqueAA>(
    [
      veiculo({ placa_norm: "AAA1A11" }),
      veiculo({ placa_norm: "BBB2B22", cod_empresa: 9, patio: "OUTRA LOJA" }),
      veiculo({ placa_norm: "DDD4D44", patio: "PREPARACAO" }),
    ].map((v) => [v.placa_norm, v]),
  );
  const vendas = new Map<string, VendaNbsAA>([
    ["CCC3C33", { data_venda: "2026-12-12" }],
    // Venda ANTERIOR ao primeiro anúncio da janela: passagem antiga da placa, não vale.
    ["EEE5E55", { data_venda: "2026-11-20" }],
    ["FFF6F66", { data_venda: "2026-12-06" }],
  ]);
  const q = quadroPresencaNoSistema(placas, estoque, vendas);
  const linha = (s: string) => {
    const l = q.find((x) => x.situacao === s);
    assert.ok(l, `linha ${s}`);
    return l;
  };
  const nomes = (xs: { placa: PlacaAA }[]) => xs.map((x) => x.placa.placa_norm);

  it("ordem fixa Em oferta, Suspenso, Vendido e depois as outras que aparecerem", () => {
    assert.deepEqual(q.map((l) => l.situacao), ["em_oferta", "suspenso", "vendido", "inativo"]);
  });

  it("presença por placa em qualquer Loja/Pátio; cada placa uma vez, pelo anúncio mais recente", () => {
    assert.deepEqual(nomes(linha("em_oferta").sim), ["AAA1A11", "BBB2B22"]);
    assert.deepEqual(nomes(linha("em_oferta").nao), ["CCC3C33"]);
    assert.deepEqual(nomes(linha("suspenso").sim), ["DDD4D44"]);
    assert.deepEqual(nomes(linha("suspenso").nao), ["EEE5E55"]);
    assert.deepEqual(nomes(linha("vendido").nao), ["FFF6F66", "GGG7G77"]);
    assert.deepEqual(nomes(linha("inativo").nao), ["HHH8H88"]);
    const total = q.reduce((s, l) => s + l.sim.length + l.nao.length, 0);
    assert.equal(total, placas.length);
  });

  it("para quem não está no sistema: venda do NBS pela regra vendaValida", () => {
    const venda = (s: string, p: string) => [...linha(s).nao].find((i) => i.placa.placa_norm === p)?.venda ?? null;
    assert.deepEqual(venda("em_oferta", "CCC3C33"), { data_venda: "2026-12-12" });
    assert.equal(venda("suspenso", "EEE5E55"), null);
    assert.deepEqual(venda("vendido", "FFF6F66"), { data_venda: "2026-12-06" });
    assert.equal(venda("vendido", "GGG7G77"), null);
    assert.ok(linha("em_oferta").sim.every((i) => i.no_sistema && i.veiculo !== null && i.venda === null));
  });

  it("linhas Em oferta, Suspenso e Vendido aparecem zeradas quando o arquivo não tem a situação", () => {
    const so = quadroPresencaNoSistema(agruparPorPlaca([anuncio({ numero: 1, placa_norm: "AAA1A11" })]), new Map(), new Map());
    assert.deepEqual(so.map((l) => [l.situacao, l.sim.length, l.nao.length]), [
      ["em_oferta", 0, 1],
      ["suspenso", 0, 0],
      ["vendido", 0, 0],
    ]);
  });

  it("montarVisaoAA expõe o quadro", () => {
    const r = lerCenario();
    const v = montarVisaoAA(r.anuncios, r.meta, AGORA, { estoque: [], estoquePorPlaca: new Map(), vendas: new Map() });
    assert.equal(v.presenca.reduce((s, l) => s + l.nao.length, 0), v.placas.length);
  });
});
