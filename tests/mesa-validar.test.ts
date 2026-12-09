/**
 * Validações da mesa (arquitetura §3.3–3.4): matriz de limites nas bordas
 * exatas, custo mudou, diff contra a vigente e payload da RPC.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  montarDecisoesPayload,
  resumirValidacao,
  validarDecisao,
  type ContextoAtual,
  type EntradaValidacao,
} from "@/lib/mesa/validar";
import type { ValorLido } from "@/lib/mesa/parser-upload";
import { LIMITES_MESA } from "@/lib/mesa/limites";
import type { DecisaoVigente, ItemRodada } from "@/lib/mesa/tipos";

const ITEM: ItemRodada = {
  id: 1, ordem: 1, chassi: "9BF1", placa: "ABC1D23", cod_empresa: 2, loja_nome: null, patio: null,
  marca: "FORD", modelo: "KA", ano_fabricacao: 2019, ano_modelo: 2020, km: 1, cor: null, dias_patio: 1,
  custo_entrada: 101000, valoriza: 1000, custo_real: 100000, fipe: null, preco_venda: null,
};

const ok = (valor: number): ValorLido => ({ tipo: "ok", valor });
const vazio: ValorLido = { tipo: "vazio" };

function v(min: ValorLido, compre: ValorLido, over: Partial<EntradaValidacao> = {}) {
  return validarDecisao({ item: ITEM, minimo: min, compre, observacao: null, vigente: null, contexto: null, ...over });
}

const codigos = (r: ReturnType<typeof validarDecisao>) => r.ocorrencias.map((o) => `${o.codigo}:${o.nivel}`);

function vigente(min: number | null, compre: number | null, obs: string | null = null): DecisaoVigente {
  return { id: 9, item_id: 1, valor_minimo: min, valor_compre_por: compre, observacao: obs, origem: "xlsx", publicado_em: null, criado_em: "2026-12-09T00:00:00Z" };
}

describe("limites: Mínimo ÷ custo real (custo 100.000)", () => {
  const casos: [number, string[]][] = [
    [84999.99, ["MUITO_ABAIXO_CUSTO:bloqueio"]],
    [85000, ["ABAIXO_CUSTO:aviso"]],
    [99999.99, ["ABAIXO_CUSTO:aviso"]],
    [100000, []],
    [140000, []],
    [140000.01, ["ACIMA_CUSTO:aviso"]],
    [300000, ["ACIMA_CUSTO:aviso"]],
    [300000.01, ["MUITO_ACIMA_CUSTO:bloqueio"]],
  ];
  for (const [min, esperado] of casos) {
    it(`Mínimo ${min}`, () => {
      // Compre por = Mínimo (sem COMPRE_LONGE_MINIMO)
      assert.deepEqual(codigos(v(ok(min), ok(min))), esperado);
    });
  }
});

describe("limites: FIPE (100.000)", () => {
  const item = { ...ITEM, fipe: 100000, custo_real: 90000 };
  it("100% passa; 100,01% aviso; 150% aviso; 150,01% bloqueio", () => {
    const r = (min: number, cp: number) => codigos(validarDecisao({ item, minimo: ok(min), compre: ok(cp), observacao: null, vigente: null, contexto: null }));
    assert.deepEqual(r(100000, 100000), []);
    assert.deepEqual(r(100000, 100000.01), ["ACIMA_FIPE:aviso"]);
    assert.deepEqual(r(110000, 110000), ["ACIMA_FIPE:aviso", "ACIMA_FIPE:aviso"]);
    assert.deepEqual(r(110000, 150000), ["ACIMA_FIPE:aviso", "ACIMA_FIPE:aviso", "COMPRE_LONGE_MINIMO:aviso"]);
    assert.deepEqual(r(110000, 150000.01), ["ACIMA_FIPE:aviso", "MUITO_ACIMA_FIPE:bloqueio", "COMPRE_LONGE_MINIMO:aviso"]);
  });
  it("sem FIPE: nenhuma regra de FIPE", () => {
    assert.deepEqual(codigos(v(ok(100000), ok(100000))), []);
  });
});

describe("limites: Compre por ÷ Mínimo e valor absoluto", () => {
  it("120% passa, 120,01% aviso", () => {
    assert.deepEqual(codigos(v(ok(100000), ok(120000))), []);
    assert.deepEqual(codigos(v(ok(100000), ok(120000.01))), ["COMPRE_LONGE_MINIMO:aviso"]);
  });
  it("R$ 999,99 parece milhar; R$ 1.000,00 não", () => {
    const item = { ...ITEM, custo_real: 1000 };
    const r = (n: number) => codigos(validarDecisao({ item, minimo: ok(n), compre: ok(1000), observacao: null, vigente: null, contexto: null }));
    assert.ok(r(999.99).includes("PARECE_MILHAR:bloqueio"));
    assert.ok(!r(1000).includes("PARECE_MILHAR:bloqueio"));
  });
  it("Compre por menor que o Mínimo bloqueia", () => {
    assert.ok(codigos(v(ok(100000), ok(99999.99))).includes("COMPRE_MENOR_MINIMO:bloqueio"));
  });
  it("ilegível e negativo bloqueiam", () => {
    assert.equal(v({ tipo: "ilegivel", bruto: "x" }, ok(100000)).nivel, "bloqueio");
    assert.equal(v(ok(100000), { tipo: "negativo", valor: -1 }).nivel, "bloqueio");
  });
  it("sem custo real: aviso SEM_CUSTO_PARA_COMPARAR", () => {
    const item = { ...ITEM, custo_real: null };
    const r = validarDecisao({ item, minimo: ok(50000), compre: ok(52000), observacao: null, vigente: null, contexto: null });
    assert.deepEqual(codigos(r), ["SEM_CUSTO_PARA_COMPARAR:aviso"]);
  });
  it("os limites são os aprovados (A4)", () => {
    assert.equal(LIMITES_MESA.minimoCustoBloqueioAbaixoPct, 85);
    assert.equal(LIMITES_MESA.minimoCustoAvisoAcimaPct, 140);
    assert.equal(LIMITES_MESA.minimoCustoBloqueioAcimaPct, 300);
    assert.equal(LIMITES_MESA.fipeBloqueioAcimaPct, 150);
    assert.equal(LIMITES_MESA.compreMinimoAvisoAcimaPct, 120);
    assert.equal(LIMITES_MESA.valorMinimoAbsoluto, 1000);
  });
});

describe("contexto atual: custo mudou, saiu do estoque, rodada mais nova", () => {
  const ctx = (o: Partial<ContextoAtual>): ContextoAtual => ({ noEstoque: true, custoAtual: 100000, rodadaMaisNova: null, ...o });
  it("custo mudou ≥ R$ 1,00 avisa e a faixa usa o custo ATUAL", () => {
    // snapshot 100.000; atual 120.000 → Mínimo 110.000 fica abaixo do custo atual
    const r = v(ok(110000), ok(110000), { contexto: ctx({ custoAtual: 120000 }) });
    assert.deepEqual(codigos(r), ["CUSTO_MUDOU:aviso", "ABAIXO_CUSTO:aviso"]);
    assert.match(r.ocorrencias[0].mensagem, /100\.000 → 120\.000/);
  });
  it("diferença de R$ 0,99 não avisa", () => {
    assert.deepEqual(codigos(v(ok(110000), ok(110000), { contexto: ctx({ custoAtual: 100000.99 }) })), []);
  });
  it("saiu do estoque: aviso e faixa pelo snapshot", () => {
    assert.deepEqual(codigos(v(ok(110000), ok(110000), { contexto: ctx({ noEstoque: false, custoAtual: null }) })), ["SAIU_DO_ESTOQUE:aviso"]);
  });
  it("em rodada mais nova: aviso", () => {
    assert.deepEqual(codigos(v(ok(110000), ok(110000), { contexto: ctx({ rodadaMaisNova: 15 }) })), ["EM_RODADA_MAIS_NOVA:aviso"]);
  });
});

describe("vazio, incompleto, duplicado e diff contra a vigente", () => {
  it("os dois vazios sem vigente: sem decisão, não muda nada", () => {
    const r = v(vazio, vazio);
    assert.equal(r.nivel, "sem_decisao");
    assert.equal(r.mudou, false);
  });
  it("vazio sobre vigente: decisão removida (aviso) e muda", () => {
    const r = v(vazio, vazio, { vigente: vigente(100000, 105000) });
    assert.deepEqual(codigos(r), ["DECISAO_REMOVIDA:aviso"]);
    assert.equal(r.mudou, true);
  });
  it("só um preenchido: incompleto", () => {
    assert.deepEqual(codigos(v(ok(100000), vazio)), ["INCOMPLETO:aviso"]);
  });
  it("reenvio idêntico (inclusive ao centavo): não muda", () => {
    assert.equal(v(ok(100000.5), ok(105000), { vigente: vigente(100000.5, 105000) }).mudou, false);
    assert.equal(v(ok(100000.51), ok(105000), { vigente: vigente(100000.5, 105000) }).mudou, true);
  });
  it("só a observação mudou: muda", () => {
    const r = validarDecisao({ item: ITEM, minimo: ok(100000), compre: ok(105000), observacao: "trocar pneus", vigente: vigente(100000, 105000), contexto: null });
    assert.equal(r.mudou, true);
  });
  it("duplicado igual avisa, diferente bloqueia; ID×placa bloqueia", () => {
    assert.deepEqual(codigos(v(ok(100000), ok(100000), { duplicado: { linhas: [5, 9], iguais: true } })), ["DUPLICADO:aviso"]);
    assert.equal(v(ok(100000), ok(100000), { duplicado: { linhas: [5, 9], iguais: false } }).nivel, "bloqueio");
    assert.equal(v(ok(100000), ok(100000), { conflitoIdPlaca: true }).nivel, "bloqueio");
  });
});

describe("payload de mesa_aplicar_decisoes", () => {
  const linha = (itemId: number, r: ReturnType<typeof validarDecisao>, over: { excluida?: boolean; origem?: "xlsx" | "manual" } = {}) => ({
    itemId, resultado: r, origem: over.origem ?? ("xlsx" as const), excluida: over.excluida ?? false, custoAtual: 100000,
  });

  it("corrigida no resumo vai com origem manual; excluída, bloqueada e vazia-sem-vigente ficam fora", () => {
    const linhas = [
      linha(1, v(ok(100000), ok(105000)), { origem: "manual" }),
      linha(2, v(ok(100000), ok(105000)), { excluida: true }),
      linha(3, v(ok(100000), ok(90000))),
      linha(4, v(vazio, vazio)),
      linha(5, v(vazio, vazio, { vigente: vigente(1, 2) })),
      linha(6, v(ok(120000.01), ok(120000.01))),
    ];
    const p = montarDecisoesPayload(linhas);
    assert.deepEqual(p.map((x) => x.item_id), [1, 5, 6]);
    assert.equal(p[0].origem, "manual");
    assert.deepEqual(p[1], { item_id: 5, origem: "xlsx", valor_minimo: null, valor_compre_por: null, observacao: null, custo_real_no_upload: 100000, avisos: ["DECISAO_REMOVIDA"] });
    assert.deepEqual(p[2].avisos, []);

    const r = resumirValidacao(linhas);
    assert.deepEqual(r, { ok: 2, avisos: 1, bloqueios: 1, sem_decisao: 1, alterados: 4, inalterados: 1, excluidos: 1 });
  });
});

describe("mudouValor (LOW 4: só observação não derruba o \"Já subi\")", () => {
  it("só a observação mudou: mudou=true, mudouValor=false", () => {
    const r = v(ok(110000), ok(120000), { observacao: "nova nota", vigente: vigente(110000, 120000, "antiga") });
    assert.equal(r.mudou, true);
    assert.equal(r.mudouValor, false);
  });
  it("Mínimo mudou um centavo: mudouValor=true", () => {
    const r = v(ok(110000.01), ok(120000), { vigente: vigente(110000, 120000) });
    assert.equal(r.mudouValor, true);
  });
});
