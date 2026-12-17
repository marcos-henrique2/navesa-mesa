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
  cruzarForaDeOferta,
  montarVisaoAA,
  naoAnunciados,
  pelaPlaca,
  placasParecidas,
  quadroPresencaNoSistema,
  vendaDaPlaca,
  agruparPorPlaca,
  type VeiculoEstoqueAA,
  type VendaNbsAA,
} from "@/lib/conferencia-auto-avaliar/anuncios";
import { combinarPartes, montarFonteExportacoes } from "@/lib/conferencia-auto-avaliar/combinar-arquivos";
import { variantes } from "@/lib/conferencia-auto-avaliar/cruzamentos-queries";
import { placaOutroFormato } from "@/lib/utils/placa";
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

describe("placa antiga × Mercosul", () => {
  it("converte o 5º caractere: dígito d ↔ letra 'A'+d, nos dois sentidos", () => {
    assert.equal(placaOutroFormato("QKF8670"), "QKF8G70");
    assert.equal(placaOutroFormato("QKF8G70"), "QKF8670");
    assert.equal(placaOutroFormato("ABC1034"), "ABC1A34");
    assert.equal(placaOutroFormato("ABC1J34"), "ABC1934");
    assert.equal(placaOutroFormato("ABC1K34"), null); // Mercosul depois de J não tem forma antiga
    assert.equal(placaOutroFormato("ABC12"), null);
    assert.equal(placaOutroFormato(""), null);
  });

  it("pelaPlaca acha no outro formato; vendaDaPlaca pega a mais recente dos dois", () => {
    const estoque = new Map([["QKF8G70", veiculo({ placa_norm: "QKF8G70" })]]);
    assert.equal(pelaPlaca(estoque, "QKF8670")?.placa_norm, "QKF8G70");
    assert.equal(pelaPlaca(estoque, "QKF8G70")?.placa_norm, "QKF8G70");
    assert.equal(pelaPlaca(estoque, "QKF8671"), null);
    assert.equal(pelaPlaca(estoque, ""), null);
    const vendas = new Map<string, VendaNbsAA>([
      ["QKF8670", { data_venda: "2026-10-01" }],
      ["QKF8G70", { data_venda: "2026-12-01" }],
      ["AAA1A11", { data_venda: null }],
      ["AAA1011", { data_venda: "2026-09-01" }],
    ]);
    assert.deepEqual(vendaDaPlaca(vendas, "QKF8670"), { data_venda: "2026-12-01" });
    assert.deepEqual(vendaDaPlaca(vendas, "AAA1A11"), { data_venda: "2026-09-01" });
    assert.equal(vendaDaPlaca(vendas, "ZZZ9Z99"), null);
  });

  it("consulta de vendas busca os dois formatos, com e sem hífen", () => {
    assert.deepEqual(variantes("QKF8670"), ["QKF8670", "QKF-8670", "QKF8G70", "QKF-8G70"]);
    assert.deepEqual(variantes("ABC1K34"), ["ABC1K34", "ABC-1K34"]);
  });

  it("vale nos cruzamentos dos anúncios: quadro, fora de oferta e não anunciado", () => {
    const placas = agruparPorPlaca([
      {
        ...juntarAnuncios([parteListagem()]).anuncios[0],
        numero: 9001,
        placa_raw: "QKF8670",
        placa_norm: "QKF8670",
        situacao: "suspenso",
        inclusao: "2026-12-01T12:00:00.000Z",
        validade: "2026-12-01T21:00:00.000Z",
      },
    ]);
    const v = veiculo({ placa_norm: "QKF8G70" });
    const estoque = new Map([[v.placa_norm, v]]);
    const q = quadroPresencaNoSistema(placas, estoque, new Map());
    const susp = q.find((l) => l.situacao === "suspenso");
    assert.equal(susp?.sim.length, 1);
    assert.equal(susp?.sim[0].outro_formato, true);
    assert.equal(cruzarForaDeOferta(placas, AGORA, estoque, new Map()).fora[0].estado, "republicar");
    assert.deepEqual(naoAnunciados([v], new Set(["QKF8670"]), AGORA), []);
  });
});

describe("placa parecida", () => {
  const estoque = new Map(["PRC1A28", "QKF8G70", "ABC1234", "PRC1A"].map((p) => [p, veiculo({ placa_norm: p })]));
  it("acha placa a exatamente 1 caractere", () => {
    assert.deepEqual(placasParecidas("PRC1A23", estoque).map((v) => v.placa_norm), ["PRC1A28"]);
  });
  it("a mesma placa no outro formato não é 'parecida'; 2 caracteres, tamanho diferente ou igual também não", () => {
    assert.deepEqual(placasParecidas("QKF8670", estoque), []);
    assert.deepEqual(placasParecidas("QKF8G70", new Map([["QKF8G70", veiculo({ placa_norm: "QKF8G70" })]])), []);
    assert.deepEqual(placasParecidas("PRC1A", estoque), []);
    assert.deepEqual(placasParecidas("XYZ9999", estoque), []);
  });
});

describe("combinar arquivos (adicionar o que falta)", () => {
  const tipos = (ps: { tipo: string }[]) => ps.map((p) => p.tipo);
  it("sem conferência anterior valem os novos", () => {
    assert.deepEqual(tipos(combinarPartes(null, [parteDisp()])), ["disponiveis"]);
  });
  it("tipo novo se soma; Disponíveis depois de Listagem + Resultados", () => {
    assert.deepEqual(tipos(combinarPartes([parteListagem()], [parteDisp()])), ["listagem", "disponiveis"]);
    assert.deepEqual(
      tipos(combinarPartes([parteListagem(), parteResultados()], [parteDisp()])),
      ["listagem", "resultados", "disponiveis"],
    );
    assert.deepEqual(tipos(combinarPartes([parteDisp()], [parteListagem(), parteResultados()])), ["disponiveis", "listagem", "resultados"]);
  });
  it("repetir um tipo recomeça só com os novos", () => {
    assert.deepEqual(tipos(combinarPartes([parteListagem(), parteDisp()], [parteListagem()])), ["listagem"]);
    assert.deepEqual(tipos(combinarPartes([parteListagem()], [parteDisp(), parteListagem()])), ["disponiveis", "listagem"]);
    assert.deepEqual(tipos(combinarPartes([parteListagem()], [parteDisp(), parteDisp()])), ["disponiveis", "disponiveis"]);
  });
  it("composição: Listagem + Disponíveis é o par do dia a dia, não parcial", () => {
    assert.equal(montarFonteExportacoes([parteListagem(), parteDisp()]).composicao, "listagem_disponiveis");
    assert.equal(montarFonteExportacoes([parteListagem(), parteResultados()]).composicao, "completa");
    assert.equal(montarFonteExportacoes([parteListagem(), parteResultados(), parteDisp()]).composicao, "completa");
    assert.equal(montarFonteExportacoes([parteResultados(), parteDisp()]).composicao, "parcial");
    assert.equal(montarFonteExportacoes([parteResultados()]).composicao, "parcial");
    assert.equal(montarFonteExportacoes([parteListagem()]).composicao, "parcial");
    const so = montarFonteExportacoes([parteDisp()]);
    assert.equal(so.composicao, "so_disponiveis");
    assert.equal(so.temAnuncios, false);
    assert.equal(so.anuncios.length, 0);
    assert.equal(so.disponiveis?.veiculos.length, DISPONIVEIS.length);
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
    veiculo({ placa_norm: "PRC1A28", cod_empresa: 86 }),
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
    assert.deepEqual(l("ativo")?.sim.map((i) => i.disponivel.placa_norm), ["DSP1A11", "QKF8670", "TST3C33"]);
    assert.deepEqual(l("ativo")?.nao.map((i) => i.disponivel.placa_norm), ["DSP3C33", "PRC1A23"]);
    assert.equal(l("ativo")?.sim.find((i) => i.disponivel.placa_norm === "QKF8670")?.outro_formato, true);
    assert.equal(l("ativo")?.sim.find((i) => i.disponivel.placa_norm === "DSP1A11")?.outro_formato, false);
    assert.equal(d.ativos, 5);
    assert.equal(d.pendentes, 2);
    assert.deepEqual(l("pendente")?.sim.map((i) => i.disponivel.placa_norm), ["DSP2B22"]);
    assert.deepEqual(l("pendente")?.nao.map((i) => i.disponivel.placa_norm), ["DSP4D44"]);
  });

  it("venda no NBS conta a partir da Data Cadastro (vendaValida) → excluir do portal", () => {
    assert.deepEqual(d.vendidosCadastrados.map((i) => [i.disponivel.placa_norm, i.venda?.data_venda]), [["DSP3C33", "2026-12-09"]]);
  });

  it("placa não encontrada a 1 caractere de uma do estoque → sugestão", () => {
    assert.deepEqual(
      d.placasParecidas.map((i) => [i.disponivel.placa_norm, i.parecidas.map((p) => p.placa_norm)]),
      [["PRC1A23", ["PRC1A28"]]],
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

  it("quadro conta cada placa uma vez: Suspenso que está nos Disponíveis sai da linha Suspenso", () => {
    const sem = montarVisaoAA(parse.anuncios, parse.meta, AGORA, nbs);
    const placasDe = (vv: typeof v, s: string) =>
      [...(vv.presenca.find((l) => l.situacao === s)?.sim ?? []), ...(vv.presenca.find((l) => l.situacao === s)?.nao ?? [])].map(
        (i) => i.placa.placa_norm,
      );
    assert.ok(placasDe(sem, "suspenso").includes("TST3C33"));
    assert.ok(!placasDe(v, "suspenso").includes("TST3C33"));
    const noQuadroDisp = d.linhasQuadro.flatMap((l) => [...l.sim, ...l.nao]).map((i) => i.disponivel.placa_norm);
    assert.ok(noQuadroDisp.includes("TST3C33"));
    const total =
      v.presenca.reduce((n, l) => n + l.sim.length + l.nao.length, 0) +
      d.linhasQuadro.reduce((n, l) => n + l.sim.length + l.nao.length, 0);
    assert.equal(total, new Set([...v.placas.map((p) => p.placa_norm), ...DISPONIVEIS.map((x) => x.placa)]).size);
  });

  it("Disponível cujo anúncio mais recente está Em oferta conta só na linha Em oferta", () => {
    const comEmOferta = montarVisaoAA(parse.anuncios, parse.meta, AGORA, nbs, undefined, undefined, {
      veiculos: [...disp.veiculos, { ...disp.veiculos[0], placa_raw: "TST5E55", placa_norm: "TST5E55" }],
      total_rodape: null,
      temAnuncios: true,
    });
    const dd = comEmOferta.disponiveis;
    assert.ok(dd);
    assert.ok(dd.linhas.flatMap((l) => [...l.sim, ...l.nao]).some((i) => i.disponivel.placa_norm === "TST5E55"));
    assert.ok(!dd.linhasQuadro.flatMap((l) => [...l.sim, ...l.nao]).some((i) => i.disponivel.placa_norm === "TST5E55"));
    const emOferta = comEmOferta.presenca.find((l) => l.situacao === "em_oferta");
    assert.ok([...(emOferta?.sim ?? []), ...(emOferta?.nao ?? [])].some((i) => i.placa.placa_norm === "TST5E55"));
  });

  it("sem o arquivo de Disponíveis nada muda (disponiveis = null)", () => {
    const sem = montarVisaoAA(parse.anuncios, parse.meta, AGORA, nbs);
    assert.equal(sem.disponiveis, null);
    assert.deepEqual(sem.fora, v.fora);
    assert.equal(
      sem.presenca.reduce((n, l) => n + l.sim.length + l.nao.length, 0),
      sem.placas.length,
    );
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
