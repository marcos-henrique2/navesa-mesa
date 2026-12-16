import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  apoioCardEstoque,
  dicaCardEstoque,
  envForcaLayoutAnterior,
  lerPreferenciaLayout,
  ordemCardsEstoque,
  resolverLayoutEstoque,
  rotuloCardEstoque,
  valoresCardEstoque,
  type KpisEstoque,
} from "@/lib/veiculos/layout-estoque";

describe("envForcaLayoutAnterior", () => {
  it("ausente, vazio, 0 e false não forçam", () => {
    for (const v of [undefined, null, "", "0", "false", "nao", "novo"]) {
      assert.equal(envForcaLayoutAnterior(v), false, String(v));
    }
  });
  it("1, true, sim, anterior e antigo forçam (sem diferenciar caixa e espaços)", () => {
    for (const v of ["1", "true", "TRUE", " sim ", "anterior", "Antigo"]) {
      assert.equal(envForcaLayoutAnterior(v), true, v);
    }
  });
});

describe("lerPreferenciaLayout", () => {
  it("só aceita 'anterior' e 'novo'", () => {
    assert.equal(lerPreferenciaLayout("anterior"), "anterior");
    assert.equal(lerPreferenciaLayout("novo"), "novo");
    assert.equal(lerPreferenciaLayout(null), null);
    assert.equal(lerPreferenciaLayout("\"anterior\""), null);
    assert.equal(lerPreferenciaLayout("ANTERIOR"), null);
  });
});

describe("resolverLayoutEstoque", () => {
  it("sem nada, layout novo", () => {
    assert.equal(resolverLayoutEstoque({ forcadoPorEnv: false, preferencia: null }), "novo");
  });
  it("a preferência da pessoa vale quando a variável está desligada", () => {
    assert.equal(resolverLayoutEstoque({ forcadoPorEnv: false, preferencia: "anterior" }), "anterior");
    assert.equal(resolverLayoutEstoque({ forcadoPorEnv: false, preferencia: "novo" }), "novo");
  });
  it("a variável força o anterior por cima da preferência", () => {
    assert.equal(resolverLayoutEstoque({ forcadoPorEnv: true, preferencia: "novo" }), "anterior");
    assert.equal(resolverLayoutEstoque({ forcadoPorEnv: true, preferencia: null }), "anterior");
  });
});

describe("ordemCardsEstoque", () => {
  it("novo: ordem dos botões de cima — Total, Real, Preparação", () => {
    assert.deepEqual(ordemCardsEstoque("novo"), ["all", "real", "prep"]);
  });
  it("anterior: ordem de antes — Real, Preparação, Total", () => {
    assert.deepEqual(ordemCardsEstoque("anterior"), ["real", "prep", "all"]);
  });
  it("os dois layouts têm os mesmos 3 cards (nada some)", () => {
    assert.deepEqual([...ordemCardsEstoque("novo")].sort(), [...ordemCardsEstoque("anterior")].sort());
  });
});

describe("rótulos", () => {
  it("novo segue o protótipo; anterior mantém o texto de antes", () => {
    assert.equal(rotuloCardEstoque("all", "novo"), "Total (custo de fábrica)");
    assert.equal(rotuloCardEstoque("real", "novo"), "Estoque real (custo)");
    assert.equal(rotuloCardEstoque("prep", "novo"), "Em preparação (custo)");
    assert.equal(rotuloCardEstoque("all", "anterior"), "TOTAL (custo de fábrica)");
    assert.equal(rotuloCardEstoque("real", "anterior"), "Estoque REAL (custo)");
    assert.equal(rotuloCardEstoque("prep", "anterior"), "Em PREPARAÇÃO (custo)");
  });
  it("apoio igual ao de antes", () => {
    assert.equal(apoioCardEstoque("all", "214"), "214 carros");
    assert.equal(apoioCardEstoque("real", "190"), "190 carros");
    assert.equal(apoioCardEstoque("prep", "24"), "24 em preparação");
  });
  it("dica do card", () => {
    assert.equal(dicaCardEstoque("real", true), "Visão atual");
    assert.equal(dicaCardEstoque("prep", false), "Mostrar só preparação");
    assert.equal(dicaCardEstoque("all", false), "Mostrar tudo");
  });
});

describe("valoresCardEstoque", () => {
  const kpis: KpisEstoque = {
    realQt: 190, prepQt: 24, realRs: 18826483.17, prepRs: 2441326.05,
    totalQt: 214, totalRs: 18826483.17 + 2441326.05,
  };
  it("só escolhe o campo de kpis, centavo a centavo, sem recalcular", () => {
    assert.deepEqual(valoresCardEstoque("real", kpis), { rs: 18826483.17, qt: 190 });
    assert.deepEqual(valoresCardEstoque("prep", kpis), { rs: 2441326.05, qt: 24 });
    assert.deepEqual(valoresCardEstoque("all", kpis), { rs: kpis.totalRs, qt: 214 });
  });
});
