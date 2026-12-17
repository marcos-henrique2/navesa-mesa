/**
 * Conferência Auto Avaliar — exportação "Veículos Disponíveis" do Dashboard do portal (17/12/2026):
 * parser, painel Anúncios × Disponíveis e "Disponível (sem anúncio)" × está no sistema.
 * Fixtures 100% sintéticas (`tests/fixtures/anuncios-aa-sinteticos.ts`).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  identificarArquivoAA,
  juntarAnuncios,
  juntarDisponiveis,
  lerArquivoAnuncios,
  parseAnunciosAutoAvaliar,
  type ParteArquivoAA,
} from "@/lib/parsers/auto-avaliar-anuncios-xlsx";
import {
  montarVisaoAA,
  placasParecidas,
  type VeiculoEstoqueAA,
  type VendaNbsAA,
} from "@/lib/conferencia-auto-avaliar/anuncios";
import {
  AGORA,
  CENARIO,
  DISPONIVEIS,
  LAUDO_FALSO,
  USUARIO_FALSO,
  planilhaDisponiveis,
  planilhaListagem,
  planilhaResultados,
} from "./fixtures/anuncios-aa-sinteticos";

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

function ler(nome: string, bytes: Uint8Array): ParteArquivoAA {
  const r = lerArquivoAnuncios({ nome, bytes });
  assert.ok(r.ok, "leitura deveria passar");
  return r.parte;
}

const parteDisp = () => ler("Relatorio 3.xlsx", planilhaDisponiveis(DISPONIVEIS));
const parteListagem = () => ler("Listagem de Anúncios 1797445835626.xlsx", planilhaListagem(CENARIO));
const parteResultados = () => ler("Resultados Gerenciais 1797446088954.xlsx", planilhaResultados(CENARIO));

describe("parser de Veículos Disponíveis", () => {
  it("identifica pelo cabeçalho", () => {
    assert.equal(identificarArquivoAA(planilhaDisponiveis(DISPONIVEIS)), "disponiveis");
    assert.equal(identificarArquivoAA(planilhaListagem(CENARIO)), "listagem");
    assert.equal(identificarArquivoAA(planilhaResultados(CENARIO)), "resultados");
  });

  it("uma linha por veículo; ignora linha em branco e o rodapé 'Total de veículos'", () => {
    const p = parteDisp();
    assert.equal(p.tipo, "disponiveis");
    assert.equal(p.itens.length, DISPONIVEIS.length);
    assert.ok(p.tipo === "disponiveis" && p.total_rodape === DISPONIVEIS.length);
    assert.deepEqual(p.avisos, []);
  });

  it("descarta Link Laudo e Usuário Inclusão na leitura", () => {
    const txt = JSON.stringify(parteDisp());
    assert.ok(!txt.includes(LAUDO_FALSO));
    assert.ok(!txt.includes("laudo.exemplo"));
    assert.ok(!txt.includes(USUARIO_FALSO));
  });

  it("converte campos: status sem caixa, data de cadastro em São Paulo, 0/vazio como ausência", () => {
    const p = parteDisp();
    assert.ok(p.tipo === "disponiveis");
    const [a] = p.itens;
    assert.equal(a.placa_norm, "DSP1A11");
    assert.equal(a.status, "ativo");
    assert.equal(a.data_cadastro, "2026-12-01T03:00:00.000Z");
    assert.equal(a.minimo, 100000);
    assert.equal(a.compre_por, 110000);
    assert.equal(a.web, null);
    assert.equal(a.aav, 98000.5);
    assert.equal(a.qtd_ofertas, 0);
    assert.equal(a.loja, "NAVESA - GO/GWM");
    assert.equal(p.itens.find((v) => v.placa_norm === "TST3C33")?.status, "ativo");
    assert.equal(p.itens.find((v) => v.placa_norm === "DSP2B22")?.status, "pendente");
  });

  it("rodapé diferente da contagem gera aviso", () => {
    const p = ler("d.xlsx", planilhaDisponiveis(DISPONIVEIS, 99));
    assert.ok(p.avisos.some((a) => a.includes("99")));
  });

  it("status desconhecido gera aviso", () => {
    const p = ler("d.xlsx", planilhaDisponiveis([{ id: 1, placa: "ZZZ9Z99", status: "Bloqueado", cadastro: "01/12/2026" }]));
    assert.ok(p.tipo === "disponiveis" && p.itens[0].status === "desconhecido");
    assert.ok(p.avisos.some((a) => a.includes("Bloqueado")));
  });

  it("não entra nos anúncios: juntarAnuncios ignora a parte, juntarDisponiveis a devolve", () => {
    const so2 = juntarAnuncios([parteListagem(), parteResultados()]);
    const com3 = juntarAnuncios([parteDisp(), parteListagem(), parteResultados()]);
    assert.deepEqual(com3.anuncios, so2.anuncios);
    assert.equal(com3.meta.falta, null);
    const d = juntarDisponiveis([parteListagem(), parteDisp()]);
    assert.ok(d);
    assert.equal(d.veiculos.length, DISPONIVEIS.length);
    assert.equal(juntarDisponiveis([parteListagem()]), null);
    const r = parseAnunciosAutoAvaliar([{ nome: "d.xlsx", bytes: planilhaDisponiveis(DISPONIVEIS) }]);
    assert.ok(r.ok && r.anuncios.length === 0);
  });

  it("dois arquivos de Disponíveis: vale o primeiro, com aviso", () => {
    const d = juntarDisponiveis([parteDisp(), ler("outro.xlsx", planilhaDisponiveis(DISPONIVEIS.slice(0, 1)))]);
    assert.ok(d);
    assert.equal(d.nome, "Relatorio 3.xlsx");
    assert.ok(d.avisos.some((a) => a.includes("Dois arquivos")));
  });
});

describe("placa parecida", () => {
  const estoque = new Map(["QKF8G70", "QKF8G71", "ABC1234", "QKF867"].map((p) => [p, veiculo({ placa_norm: p })]));
  it("acha placa a exatamente 1 caractere (6↔G)", () => {
    assert.deepEqual(placasParecidas("QKF8670", estoque).map((v) => v.placa_norm), ["QKF8G70"]);
  });
  it("2 caracteres de diferença, tamanho diferente ou placa igual não contam", () => {
    assert.deepEqual(placasParecidas("QKF8G70", new Map([["QKF8G70", veiculo({ placa_norm: "QKF8G70" })]])), []);
    assert.deepEqual(placasParecidas("QKF86", estoque), []);
    assert.deepEqual(placasParecidas("XYZ9999", estoque), []);
  });
});

describe("visão com Veículos Disponíveis", () => {
  const partes = [parteListagem(), parteResultados(), parteDisp()];
  const parse = juntarAnuncios(partes);
  const disp = juntarDisponiveis(partes);
  assert.ok(disp);
  const estoqueLista = [
    veiculo({ placa_norm: "DSP1A11" }),
    veiculo({ placa_norm: "DSP2B22", cod_empresa: 82, patio: "GWM" }),
    veiculo({ placa_norm: "QKF8G70", cod_empresa: 82 }),
    veiculo({ placa_norm: "TST3C33" }),
    veiculo({ placa_norm: "NOV1A11" }), // Aeroporto, sem anúncio e fora dos Disponíveis
  ];
  const nbs = {
    estoque: estoqueLista,
    estoquePorPlaca: new Map(estoqueLista.map((v) => [v.placa_norm, v])),
    vendas: new Map<string, VendaNbsAA>([
      ["DSP3C33", { data_venda: "2026-12-09" }],
      // Venda ANTES do cadastro no portal: passagem antiga da placa, não vale.
      ["DSP4D44", { data_venda: "2026-11-20" }],
    ]),
  };
  const v = montarVisaoAA(parse.anuncios, parse.meta, AGORA, nbs, undefined, undefined, {
    veiculos: disp.veiculos,
    total_rodape: disp.total_rodape,
    temAnuncios: true,
  });
  const d = v.disponiveis;
  assert.ok(d);

  it("painel: Anúncios = placas Em oferta, Disponíveis = linhas, total = soma", () => {
    const emOferta = v.placas.filter((p) => p.atual.situacao === "em_oferta").length;
    assert.equal(d.anuncios, emOferta);
    assert.equal(d.disponiveis, DISPONIVEIS.length);
    assert.equal(d.total_portal, emOferta + DISPONIVEIS.length);
    assert.equal(d.total_rodape, DISPONIVEIS.length);
    assert.deepEqual(d.tambemNosAnuncios, ["TST3C33"]);
  });

  it("linhas Ativo × Pendente com Sim/Não", () => {
    const l = (s: string) => d.linhas.find((x) => x.status === s);
    assert.deepEqual(d.linhas.map((x) => x.status), ["ativo", "pendente"]);
    assert.deepEqual(l("ativo")?.sim.map((i) => i.disponivel.placa_norm), ["DSP1A11", "TST3C33"]);
    assert.deepEqual(l("ativo")?.nao.map((i) => i.disponivel.placa_norm), ["DSP3C33", "QKF8670"]);
    assert.deepEqual(l("pendente")?.sim.map((i) => i.disponivel.placa_norm), ["DSP2B22"]);
    assert.deepEqual(l("pendente")?.nao.map((i) => i.disponivel.placa_norm), ["DSP4D44"]);
  });

  it("venda no NBS conta a partir da Data Cadastro (vendaValida) → excluir do portal", () => {
    assert.deepEqual(d.vendidosCadastrados.map((i) => [i.disponivel.placa_norm, i.venda?.data_venda]), [["DSP3C33", "2026-12-09"]]);
  });

  it("placa não encontrada a 1 caractere de uma do estoque → sugestão", () => {
    assert.deepEqual(
      d.placasParecidas.map((i) => [i.disponivel.placa_norm, i.parecidas.map((p) => p.placa_norm)]),
      [["QKF8670", ["QKF8G70"]]],
    );
  });

  it("'No estoque e não anunciado' não muda, mas marca quem está nos Disponíveis", () => {
    const sem = montarVisaoAA(parse.anuncios, parse.meta, AGORA, nbs);
    assert.deepEqual(
      v.naoAnunciados.map((n) => n.veiculo.placa_norm),
      sem.naoAnunciados.map((n) => n.veiculo.placa_norm),
    );
    assert.deepEqual(v.naoAnunciados.map((n) => n.veiculo.placa_norm), ["DSP1A11", "NOV1A11"]);
    assert.equal(v.naoAnunciados.find((n) => n.veiculo.placa_norm === "DSP1A11")?.cadastrado_no_portal?.status, "ativo");
    assert.equal(v.naoAnunciados.find((n) => n.veiculo.placa_norm === "NOV1A11")?.cadastrado_no_portal, null);
    assert.ok(sem.naoAnunciados.every((n) => n.cadastrado_no_portal === null));
  });

  it("sem o arquivo de Disponíveis nada muda (disponiveis = null)", () => {
    const sem = montarVisaoAA(parse.anuncios, parse.meta, AGORA, nbs);
    assert.equal(sem.disponiveis, null);
    assert.deepEqual(sem.presenca, v.presenca);
    assert.deepEqual(sem.fora, v.fora);
  });

  it("só o arquivo de Disponíveis: Anúncios e total ficam '—'", () => {
    const vazio = juntarAnuncios([parteDisp()]);
    const so = montarVisaoAA(vazio.anuncios, vazio.meta, AGORA, nbs, undefined, undefined, {
      veiculos: disp.veiculos,
      total_rodape: disp.total_rodape,
      temAnuncios: false,
    });
    assert.ok(so.disponiveis);
    assert.equal(so.disponiveis.anuncios, null);
    assert.equal(so.disponiveis.total_portal, null);
    assert.equal(so.disponiveis.disponiveis, DISPONIVEIS.length);
    assert.deepEqual(so.disponiveis.tambemNosAnuncios, []);
  });
});
