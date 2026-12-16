/**
 * Funil de Leads (repaginada): contagens = contagem por status_relacionamento, taxa de
 * passagem entre etapas e o clique que alterna o filtro.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { alternarFiltroEtapa, montarFunilLeads, ETAPAS_FUNIL } from "@/lib/leads/funil";
import {
  contarComStatusRelacionamento,
  type Lead,
  type StatusRelacionamento,
} from "@/lib/leads/leads";

function lista(qtd: Partial<Record<StatusRelacionamento, number>>): Pick<Lead, "status_relacionamento">[] {
  const out: Pick<Lead, "status_relacionamento">[] = [];
  for (const [st, n] of Object.entries(qtd) as [StatusRelacionamento, number][]) {
    for (let i = 0; i < n; i++) out.push({ status_relacionamento: st });
  }
  return out;
}

// Mesma distribuição do protótipo aprovado: 14 / 9 / 5 / 3 / 2 e 4 perdidos.
const PROTOTIPO = lista({ novo: 14, contatado: 9, respondeu: 5, negociando: 3, fechou: 2, perdido: 4 });

describe("montarFunilLeads", () => {
  it("contagem de cada etapa = contagem por status_relacionamento", () => {
    const f = montarFunilLeads(PROTOTIPO);
    const cont = contarComStatusRelacionamento(PROTOTIPO);
    for (const e of f.etapas) assert.equal(e.total, cont[e.status]);
    assert.equal(f.perdidos.total, cont.perdido);
    assert.equal(f.total, PROTOTIPO.length);
    // Soma das etapas + perdidos fecha com o total (nenhum lead fica de fora).
    assert.equal(f.etapas.reduce((s, e) => s + e.total, 0) + f.perdidos.total, f.total);
  });

  it("etapas na ordem do funil, com rótulos no plural", () => {
    const f = montarFunilLeads(PROTOTIPO);
    assert.deepEqual(f.etapas.map((e) => e.status), [...ETAPAS_FUNIL]);
    assert.deepEqual(f.etapas.map((e) => e.rotulo), ["Novos", "Contatados", "Responderam", "Negociando", "Fecharam"]);
    assert.equal(f.perdidos.rotulo, "Perdidos");
  });

  it("taxa de passagem = chegaram nesta ÷ chegaram na anterior (perdidos fora)", () => {
    const f = montarFunilLeads(PROTOTIPO);
    // chegaram: 33, 19, 10, 5, 2 → 58%, 53%, 50%, 40% (os números do protótipo)
    assert.deepEqual(f.etapas.map((e) => e.taxaPassagem), [null, 58, 53, 50, 40]);
    assert.deepEqual(f.etapas.map((e) => e.etapaAnterior), [null, "Novos", "Contatados", "Responderam", "Negociando"]);
    assert.equal(f.perdidos.taxaPassagem, null);
  });

  it("etapa anterior vazia → taxa null (sem divisão por zero)", () => {
    const f = montarFunilLeads(lista({ perdido: 3 }));
    assert.deepEqual(f.etapas.map((e) => e.taxaPassagem), [null, null, null, null, null]);
  });

  it("lista vazia → tudo zerado, proporções 0", () => {
    const f = montarFunilLeads([]);
    assert.equal(f.total, 0);
    for (const e of [...f.etapas, f.perdidos]) {
      assert.equal(e.total, 0);
      assert.equal(e.proporcao, 0);
    }
  });

  it("proporção relativa à maior etapa, incluindo Perdidos", () => {
    const f = montarFunilLeads(lista({ novo: 2, perdido: 8 }));
    assert.equal(f.perdidos.proporcao, 1);
    assert.equal(f.etapas[0].proporcao, 0.25);
  });
});

describe("alternarFiltroEtapa", () => {
  it("clicar em outra etapa filtra por ela", () => {
    assert.equal(alternarFiltroEtapa<StatusRelacionamento>("todos", "novo"), "novo");
    assert.equal(alternarFiltroEtapa<StatusRelacionamento>("novo", "fechou"), "fechou");
  });
  it("clicar na etapa já filtrada volta para Todos", () => {
    assert.equal(alternarFiltroEtapa<StatusRelacionamento>("perdido", "perdido"), "todos");
  });
});
