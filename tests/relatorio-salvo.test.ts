/**
 * Relatórios salvos (puro): definição/colunas, trava otimista no cliente, membros/saíram,
 * avisos, parser do XLS do AA e export pelo motor com colunas preenchíveis.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import {
  criarDefinicao,
  lerDefinicao,
  ordenarColunasFixas,
  sugerirFormato,
  trocarFormato,
  validarEdicaoColunas,
  type ColunaPreenchivelSalva,
  type ColunaSalva,
  type DefinicaoRelatorio,
} from "@/lib/relatorios/definicao";
import {
  aplicarResposta,
  aplicarServidor,
  iniciarSalvar,
  lerEntrada,
  manterOMeu,
  usarODela,
  versaoEsperada,
  CELULA_VAZIA,
  type LinhaValor,
} from "@/lib/relatorios/celula";
import { calcularMembros, selosEntrada, type CarroManual } from "@/lib/relatorios/membros";
import { avisosDaLinha } from "@/lib/relatorios/avisos";
import { lerAvaliacoesAA, dataAAParaIso, resumirImportAA, sha256Hex } from "@/lib/aa/parser-avaliacoes";
import { construirDefSalvo, montarSalvo } from "@/lib/relatorios/exportar";
import type { VeiculoParsed } from "@/lib/parsers/tipos-nbs";
import type { VeiculoExportavel } from "@/lib/export/colunas-estoque";

let seq = 0;
const gerarId = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;

function defPatio(): DefinicaoRelatorio {
  return criarDefinicao({
    colunasCatalogo: ["modelo", "placa", "ano", "km", "dias_patio", "fipe_confirmada", "custo_real_aa", "valoriza_aa", "custo_total_sem_forplan_aa", "loja"],
    preenchiveis: [
      { label: "Valor mínimo", formato: "moeda" },
      { label: "Compre já", formato: "moeda" },
      { label: "Valor na Webmotors", formato: "moeda" },
      { label: "Observação", formato: "texto" },
    ],
    filtro: { versao: 1, patios: ["AEROPORTO", "OFICINA NAVESA AEROPORTO"] },
    modo: "automatico",
    gerarId,
  });
}

describe("definição: ordem e regras de colunas", () => {
  it("Loja escolhida em outra posição vai para 1ª e Placa para 2ª (Pátio Aeroporto)", () => {
    const d = defPatio();
    const rot = d.colunas.map((c) => (c.tipo === "catalogo" ? c.key : c.label));
    assert.deepEqual(rot, [
      "loja", "placa", "modelo", "ano", "km", "dias_patio", "fipe_confirmada", "custo_real_aa", "valoriza_aa",
      "custo_total_sem_forplan_aa", "Valor mínimo", "Compre já", "Valor na Webmotors", "Observação",
    ]);
    assert.deepEqual(validarEdicaoColunas(null, d), []);
  });

  const chaves = (cs: readonly ColunaSalva[]) => cs.map((c) => (c.tipo === "catalogo" ? c.key : c.label));

  it("Loja é opcional: sem Loja não acrescenta, Placa vai para 1ª (e entra se faltar)", () => {
    assert.deepEqual(chaves(ordenarColunasFixas([{ tipo: "catalogo", key: "modelo" }])), ["placa", "modelo"]);
    assert.deepEqual(chaves(ordenarColunasFixas([{ tipo: "catalogo", key: "modelo" }, { tipo: "catalogo", key: "placa" }])), ["placa", "modelo"]);
    const d = criarDefinicao({ colunasCatalogo: ["modelo", "placa", "km"], preenchiveis: [], filtro: { versao: 1 }, modo: "automatico", gerarId });
    assert.deepEqual(chaves(d.colunas), ["placa", "modelo", "km"]);
    assert.deepEqual(validarEdicaoColunas(null, d), []);
  });

  it("com Loja: Loja 1ª e Placa 2ª", () => {
    const r = ordenarColunasFixas([{ tipo: "catalogo", key: "loja" }, { tipo: "catalogo", key: "placa" }, { tipo: "catalogo", key: "modelo" }]);
    assert.deepEqual(chaves(r), ["loja", "placa", "modelo"]);
    const fora = ordenarColunasFixas([{ tipo: "catalogo", key: "modelo" }, { tipo: "catalogo", key: "placa" }, { tipo: "catalogo", key: "loja" }]);
    assert.deepEqual(chaves(fora), ["loja", "placa", "modelo"]);
  });

  it("validação: aceita sem Loja; recusa sem Placa e Placa fora do lugar", () => {
    const d = defPatio();
    // Relatório antigo (Loja forçada) tirando a Loja em "Editar colunas": salva.
    const semLoja: DefinicaoRelatorio = { ...d, colunas: ordenarColunasFixas(d.colunas.filter((c) => !(c.tipo === "catalogo" && c.key === "loja"))) };
    assert.equal(chaves(semLoja.colunas)[0], "placa");
    assert.deepEqual(validarEdicaoColunas(d, semLoja), []);
    const semPlaca: DefinicaoRelatorio = { ...d, colunas: d.colunas.filter((c) => !(c.tipo === "catalogo" && c.key === "placa")) };
    assert.ok(validarEdicaoColunas(d, semPlaca).some((e) => /Placa é obrigatória/.test(e)));
    const placaDepois: DefinicaoRelatorio = { ...semLoja, colunas: [...semLoja.colunas.slice(1), semLoja.colunas[0]] };
    assert.ok(validarEdicaoColunas(d, placaDepois).some((e) => /Placa tem de ser a 1ª/.test(e)));
  });

  it("avisos padrão: Compre já < Valor mínimo; Valor mínimo < Custo total sem Forplan", () => {
    const d = defPatio();
    const pr = d.colunas.filter((c): c is ColunaPreenchivelSalva => c.tipo === "preenchivel");
    const minimo = pr.find((c) => c.label === "Valor mínimo")!;
    const compre = pr.find((c) => c.label === "Compre já")!;
    assert.deepEqual(compre.avisos, [{ tipo: "abaixo_de", ref: { tipo: "preenchivel", id: minimo.id } }]);
    assert.deepEqual(minimo.avisos, [{ tipo: "abaixo_de", ref: { tipo: "catalogo", key: "custo_total_sem_forplan_aa" } }]);
    assert.equal(pr.find((c) => c.label === "Valor na Webmotors")!.avisos, undefined);
  });

  it("renomear não troca o id; apagar preenchível é recusado (use arquivar)", () => {
    const antes = defPatio();
    const ren: DefinicaoRelatorio = {
      ...antes,
      colunas: antes.colunas.map((c) => (c.tipo === "preenchivel" && c.label === "Compre já" ? { ...c, label: "Compre por" } : c)),
    };
    assert.deepEqual(validarEdicaoColunas(antes, ren), []);
    const sem: DefinicaoRelatorio = { ...antes, colunas: antes.colunas.filter((c) => !(c.tipo === "preenchivel" && c.label === "Observação")) };
    assert.match(validarEdicaoColunas(antes, sem).join(" "), /Observação.*arquivada/);
    const arq: DefinicaoRelatorio = {
      ...antes,
      colunas: antes.colunas.map((c) => (c.tipo === "preenchivel" && c.label === "Observação" ? { ...c, arquivada: true } : c)),
    };
    assert.deepEqual(validarEdicaoColunas(antes, arq), []);
  });

  it("tipo travado com valor; sem valor moeda↔número troca, texto↔número vira coluna nova", () => {
    const d = defPatio();
    const obs = d.colunas.find((c) => c.tipo === "preenchivel" && c.label === "Observação") as ColunaPreenchivelSalva;
    const min = d.colunas.find((c) => c.tipo === "preenchivel" && c.label === "Valor mínimo") as ColunaPreenchivelSalva;
    assert.equal(trocarFormato(d.colunas, min.id, "numero", true, gerarId), null);
    const t1 = trocarFormato(d.colunas, min.id, "numero", false, gerarId)!;
    assert.equal((t1.find((c) => c.tipo === "preenchivel" && c.id === min.id) as ColunaPreenchivelSalva).formato, "numero");
    const t2 = trocarFormato(d.colunas, obs.id, "moeda", false, gerarId)!;
    const novo = { ...d, colunas: t2 };
    assert.deepEqual(validarEdicaoColunas(d, novo), []);
    assert.equal((t2.find((c) => c.tipo === "preenchivel" && c.id === obs.id) as ColunaPreenchivelSalva).arquivada, true);
    // trocar texto ↔ moeda no mesmo id é recusado (o banco recusaria também)
    const errado = { ...d, colunas: d.colunas.map((c) => (c.tipo === "preenchivel" && c.id === obs.id ? { ...c, formato: "moeda" as const } : c)) };
    assert.ok(validarEdicaoColunas(d, errado).length > 0);
  });

  it("Loja/Placa fora do lugar e nome repetido são erro", () => {
    const d = defPatio();
    assert.ok(validarEdicaoColunas(null, { ...d, colunas: [...d.colunas].reverse() }).some((e) => /Loja/.test(e)));
    const dup = { ...d, colunas: [...d.colunas, { tipo: "preenchivel" as const, id: gerarId(), label: "valor minimo", formato: "moeda" as const }] };
    assert.ok(validarEdicaoColunas(d, dup).some((e) => /duas colunas/.test(e)));
  });

  it("ler definição: ida e volta; coluna de catálogo desconhecida = erro; filtro ruim não derruba", () => {
    const d = defPatio();
    const r = lerDefinicao(JSON.parse(JSON.stringify(d)));
    assert.ok(r.ok && r.filtro.ok);
    if (r.ok) assert.deepEqual(r.def.colunas, d.colunas);
    assert.equal(lerDefinicao({ ...d, colunas: [{ tipo: "catalogo", key: "nao_existe" }] }).ok, false);
    const f = lerDefinicao({ ...d, filtros: { versao: 1, cor: ["PRETO"] } });
    assert.ok(f.ok && !f.filtro.ok);
  });

  it("sugestão de tipo pelo nome", () => {
    assert.equal(sugerirFormato("Valor mínimo"), "moeda");
    assert.equal(sugerirFormato("Compre já"), "moeda");
    assert.equal(sugerirFormato("Observação"), "texto");
    assert.equal(sugerirFormato("Dias na oficina"), "numero");
  });
});

describe("célula: entrada e trava otimista", () => {
  it("lê moeda pt-BR e recusa negativo", () => {
    assert.deepEqual(lerEntrada("152.000", "moeda"), { ok: true, valor: 152000 });
    assert.deepEqual(lerEntrada("R$ 152.000,50", "moeda"), { ok: true, valor: 152000.5 });
    assert.deepEqual(lerEntrada("152000", "moeda"), { ok: true, valor: 152000 });
    assert.deepEqual(lerEntrada("1.234.567", "numero"), { ok: true, valor: 1234567 });
    assert.deepEqual(lerEntrada("", "moeda"), { ok: true, valor: null });
    assert.equal(lerEntrada("-5", "numero").ok, false);
    assert.equal(lerEntrada("abc", "moeda").ok, false);
    assert.deepEqual(lerEntrada("  ok  ", "texto"), { ok: true, valor: "ok" });
    // L4: ponto que não é milhar exato é ambíguo em moeda → recusa (não vira 150 nem 15.000).
    assert.equal(lerEntrada("150.00", "moeda").ok, false);
    assert.equal(lerEntrada("1.5", "moeda").ok, false);
    assert.equal(lerEntrada("1234.567", "moeda").ok, false);
    assert.deepEqual(lerEntrada("1.234.567", "moeda"), { ok: true, valor: 1234567 });
    assert.deepEqual(lerEntrada("150,00", "moeda"), { ok: true, valor: 150 });
    assert.deepEqual(lerEntrada("1.5", "numero"), { ok: true, valor: 1.5 });
  });

  const linha = (over: Partial<LinhaValor>): LinhaValor => ({
    relatorio_id: "r", chassi: "c", coluna_id: "k", valor_num: "152000.00", valor_texto: null,
    versao: 1, atualizado_em: "2026-12-11T14:00:00Z", atualizado_por: "ana", ...over,
  });

  it("célula nova manda versão 0; ok assume a versão do servidor", () => {
    assert.equal(versaoEsperada(CELULA_VAZIA), 0);
    const e = aplicarResposta(iniciarSalvar(CELULA_VAZIA, 152000), { status: "ok", celula: linha({}) });
    assert.equal(e.status, "ocioso");
    assert.equal(e.servidor?.valor, 152000);
    assert.equal(versaoEsperada(e), 1);
  });

  it("conflito guarda o meu e o dela; Manter o meu regrava com a versão dela; Usar o dela descarta", () => {
    const base = aplicarResposta(iniciarSalvar(CELULA_VAZIA, 152000), { status: "ok", celula: linha({}) });
    const c = aplicarResposta(iniciarSalvar(base, 150000), { status: "conflito", celula: linha({ valor_num: "151000", versao: 2 }) });
    assert.equal(c.status, "conflito");
    assert.equal(c.meu, 150000);
    assert.equal(c.dela?.valor, 151000);
    assert.deepEqual(manterOMeu(c), { valor: 150000, versaoEsperada: 2 });
    const u = usarODela(c);
    assert.equal(u.status, "ocioso");
    assert.equal(u.servidor?.valor, 151000);
  });

  it("Realtime nunca rebaixa versão nem apaga conflito em aberto", () => {
    const e = aplicarResposta(iniciarSalvar(CELULA_VAZIA, 1), { status: "ok", celula: linha({ versao: 3 }) });
    assert.equal(aplicarServidor(e, { valor: 9, versao: 2, em: "x", por: null }), e);
    assert.equal(aplicarServidor(e, { valor: 9, versao: 4, em: "x", por: null }).servidor?.valor, 9);
    const c = aplicarResposta(iniciarSalvar(e, 5), { status: "conflito", celula: linha({ versao: 4 }) });
    const c2 = aplicarServidor(c, { valor: 7, versao: 5, em: "y", por: "ana" });
    assert.equal(c2.status, "conflito");
    assert.equal(c2.dela?.valor, 7);
  });

  it("sem_mudanca apagando célula inexistente fica vazia", () => {
    const e = aplicarResposta(iniciarSalvar(CELULA_VAZIA, null), { status: "sem_mudanca", celula: null });
    assert.equal(e.servidor, null);
    assert.equal(e.status, "ocioso");
  });
});

function v(i: number, over: Partial<VeiculoParsed> = {}): VeiculoParsed {
  return {
    cod_empresa: 2, chassi: `CH${i}`, placa: `ABC${1000 + i}`, marca: "Ford", modelo: "KA", ano_fabricacao: 2020,
    ano_modelo: 2021, cor_externa: null, combustivel: null, km: 1000, patio: i % 2 ? "AEROPORTO" : "MATRIZ",
    descricao_situacao: null, preco_venda: 50000, valor_aquisicao: 40000, custo_total: 45000, dias_patio: 10,
    data_entrada: "2026-12-01", vendedor_recebeu: null, cod_proposta: null, valoriza: 0, ...over,
  } as VeiculoParsed;
}

describe("membros, saíram e selos", () => {
  const veiculos = [v(1), v(2), v(3), v(4), v(5)];
  const manual = (chassi: string, acao: "incluir" | "ocultar", em = "2026-12-11T12:00:00Z"): CarroManual => ({
    chassi, acao, placa: null, atualizado_em: em, atualizado_por: "ana",
  });

  it("automático = filtro ∪ incluídos − ocultados; saíram mostra valor guardado e ocultado", () => {
    const manuais = new Map([["CH2", manual("CH2", "incluir")], ["CH3", manual("CH3", "ocultar")]]);
    const r = calcularMembros({
      veiculos, modo: "automatico", filtro: { versao: 1, patios: ["AEROPORTO"] }, apoio: { anoRef: 2026 },
      manuais, chassisComValor: new Set(["CH9", "CH5"]), placaGuardada: () => "ZZZ9999",
    });
    assert.deepEqual(r.membros.map((m) => [m.veiculo.chassi, m.origem]), [["CH1", "filtro"], ["CH2", "manual"], ["CH5", "filtro"]]);
    assert.deepEqual(
      r.sairam.map((s) => [s.chassi, s.motivo]).sort(),
      [["CH3", "ocultado"], ["CH9", "fora_do_estoque"]],
    );
  });

  it("lista fixa ignora o filtro; filtro com erro não traz ninguém pelo filtro", () => {
    const manuais = new Map([["CH4", manual("CH4", "incluir")]]);
    const fixo = calcularMembros({ veiculos, modo: "fixo", filtro: { versao: 1 }, apoio: { anoRef: 2026 }, manuais, chassisComValor: new Set() });
    assert.deepEqual(fixo.membros.map((m) => m.veiculo.chassi), ["CH4"]);
    const erro = calcularMembros({ veiculos, modo: "automatico", filtro: null, apoio: { anoRef: 2026 }, manuais, chassisComValor: new Set() });
    assert.deepEqual(erro.membros.map((m) => m.veiculo.chassi), ["CH4"]);
  });

  it("selos: novo (entrou depois do corte) e voltou (já tinha valor antes de voltar)", () => {
    const membros = [{ veiculo: v(1), origem: "filtro" as const }, { veiculo: v(3), origem: "filtro" as const }];
    const ev = (chassi: string, em: string) => ({
      id: 1, chassi, placa: null, tipo: "entrou" as const, campo: null, antes: null, depois: null,
      antes_texto: null, depois_texto: null, origem: "nbs" as const, criado_em: em,
    });
    const s = selosEntrada({
      membros, corte: "2026-12-10T03:00:00Z", eventos: [ev("CH1", "2026-12-11T10:00:00Z"), ev("CH3", "2026-12-11T10:00:00Z")],
      manuais: new Map(), ultimoValorEm: new Map([["CH3", "2026-12-01T10:00:00Z"]]), diffLigado: true,
    });
    assert.equal(s.get("CH1"), "novo");
    assert.equal(s.get("CH3"), "voltou");
  });
});

describe("avisos por coluna", () => {
  it("Compre já < Valor mínimo, Valor mínimo < Custo total sem Forplan, e 'faltou o milhar'", () => {
    const d = defPatio();
    const pr = d.colunas.filter((c): c is ColunaPreenchivelSalva => c.tipo === "preenchivel");
    const id = (l: string) => pr.find((c) => c.label === l)!.id;
    const linha = { ...v(1), custo_total: 466735.78, valor_aquisicao: 192000, custo_forplan: 236715.94 } as unknown as VeiculoExportavel;
    const valores: Record<string, number> = { [id("Valor mínimo")]: 200000, [id("Compre já")]: 190000, [id("Valor na Webmotors")]: 152 };
    const a = avisosDaLinha(d, linha, (cid) => valores[cid] ?? null);
    assert.match(a.get(id("Valor mínimo"))![0], /abaixo de Custo total sem Forplan/);
    assert.match(a.get(id("Compre já"))![0], /abaixo de Valor mínimo/);
    assert.match(a.get(id("Valor na Webmotors"))![0], /milhar/);
  });
});

describe("export: preenchíveis com valor, na ordem da definição", () => {
  it("motor resolve preenchível por (chassi, coluna)", () => {
    const d = defPatio();
    const relDef = construirDefSalvo("Pátio Aeroporto", d, [{ rotulo: "Pátio", valor: "AEROPORTO" }]);
    const minimo = d.colunas.find((c) => c.tipo === "preenchivel" && c.label === "Valor mínimo") as ColunaPreenchivelSalva;
    const linhas = [{ ...v(1), empresa_nome: "NAVESA AEROPORTO", custo_forplan: 0 } as unknown as VeiculoExportavel];
    const m = montarSalvo(relDef, linhas, (ch, cid) => (ch === "CH1" && cid === minimo.id ? 151000 : null));
    assert.deepEqual(m.colunas.slice(0, 2).map((c) => c.label), ["Loja", "Placa"]);
    const i = m.colunas.findIndex((c) => c.label === "Valor mínimo");
    assert.equal(m.colunas[i].preenchivel, true);
    assert.equal(m.linhas[0][i], 151000);
    const vazio = montarSalvo(relDef, linhas, () => 151000, { valoresPreenchiveis: false });
    assert.equal(vazio.linhas[0][i], null);
  });
});

describe("parser do relatorio_avaliacoes (AA)", () => {
  function arquivo(linhas: unknown[][]): ArrayBuffer {
    const cab: unknown[] = Array.from({ length: 40 }, (_, i) => `Col ${i}`);
    cab[0] = "ID"; cab[3] = "Data"; cab[13] = "Status"; cab[16] = "Placa"; cab[20] = "Valor avaliado"; cab[36] = "Valor Top Dealer";
    cab[5] = "Nome do cliente"; cab[6] = "CPF";
    const ws = XLSX.utils.aoa_to_sheet([cab, ...linhas]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Plan1");
    return XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  }
  const row = (id: unknown, data: unknown, status: unknown, placa: unknown, av: unknown, td: unknown) => {
    const r: unknown[] = Array.from({ length: 40 }, () => null);
    r[0] = id; r[3] = data; r[13] = status; r[16] = placa; r[20] = av; r[36] = td; r[5] = "FULANO"; r[6] = "000.000.000-00";
    return r;
  };

  it("lê as 6 colunas (nada de cliente/CPF), data ISO -03:00, valores BR", () => {
    const r = lerAvaliacoesAA(arquivo([
      row(123456789, "10/12/2026 08:41", "Utilizado", "REU-0G14", "R$ 170.000,00", 25000),
      row("abc", null, "x", null, null, null),
      row(987654321, "09/12/2026", "aguardando mesa", "RBN2B89", 150000.5, null),
    ]));
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.equal(r.linhas.length, 2);
    assert.deepEqual(r.linhas[0], {
      aa_id: 123456789, data_avaliacao: "2026-12-10T08:41:00-03:00", status: "UTILIZADO", placa: "REU-0G14",
      valor_avaliado: 170000, valor_top_dealer: 25000,
    });
    assert.equal(r.linhas[1].status, "AGUARDANDO MESA");
    assert.equal(r.ignoradas.length, 1);
    assert.equal(Object.keys(r.linhas[0]).length, 6);
  });

  it("layout sem coluna obrigatória = erro", () => {
    const ws = XLSX.utils.aoa_to_sheet([["ID", "Placa"], [1, "ABC1234"]]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "P");
    const r = lerAvaliacoesAA(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
    assert.equal(r.ok, false);
  });

  it("aceita o cabeçalho novo do AA (ID Avaliação / Data de Avaliação / Placa da Avaliação)", () => {
    const cab: unknown[] = Array(53).fill(null);
    cab[0] = "ID Avaliação"; cab[3] = "Data de Avaliação"; cab[13] = "Status"; cab[16] = "Placa da Avaliação";
    cab[20] = "Valor avaliado"; cab[36] = "Valor Top Dealer";
    const lin: unknown[] = Array(53).fill(null);
    lin[0] = "116927258"; lin[3] = "10/12/2026 11:32:51"; lin[13] = "AVALIADO"; lin[16] = "RCJ5E39";
    lin[20] = 170000; lin[36] = 0;
    const ws = XLSX.utils.aoa_to_sheet([cab, lin]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Worksheet");
    const r = lerAvaliacoesAA(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
    assert.ok(r.ok, r.ok ? "" : r.erro);
    if (!r.ok) return;
    assert.deepEqual(r.avisos, []);
    assert.deepEqual(r.linhas[0], {
      aa_id: 116927258, data_avaliacao: "2026-12-10T11:32:51-03:00", status: "AVALIADO", placa: "RCJ5E39",
      valor_avaliado: 170000, valor_top_dealer: 0,
    });
  });

  it("serial do Excel vira data de Brasília", () => {
    assert.equal(dataAAParaIso(46366.5), "2026-12-10T12:00:00-03:00");
  });

  it("resumo: carros do relatório que passam de NBS para AA", () => {
    const r = resumirImportAA(
      [{ aa_id: 1, data_avaliacao: null, status: "UTILIZADO", placa: "RBN-2B89", valor_avaliado: 1, valor_top_dealer: 0 }],
      ["RBN2B89", "XYZ1234"],
      new Map(),
    );
    assert.deepEqual(r, { lidas: 1, distintas: 1, placasDoRelatorio: 1, nbsParaAA: 1 });
  });

  it("resumo: avaliação confiável com valor avaliado 0 continua no NBS (não conta como NBS → AA)", () => {
    const r = resumirImportAA(
      [{ aa_id: 1, data_avaliacao: null, status: "UTILIZADO", placa: "PMK6A00", valor_avaliado: 0, valor_top_dealer: 0 }],
      ["PMK6A00"],
      new Map(),
    );
    assert.deepEqual(r, { lidas: 1, distintas: 1, placasDoRelatorio: 1, nbsParaAA: 0 });
  });

  it("sha256 hex de 64", async () => {
    assert.match(await sha256Hex(new TextEncoder().encode("abc")), /^ba7816bf[0-9a-f]{56}$/);
  });
});
