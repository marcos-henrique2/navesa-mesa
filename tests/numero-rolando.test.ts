import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  easeOutQuart,
  ehPrimeiraVisita,
  inicioDaRolagem,
  lerVistos,
  marcarVista,
  valorNoInstante,
} from "@/lib/ui/numero-rolando";

describe("valorNoInstante", () => {
  it("começa no valor de partida e termina exatamente no final", () => {
    assert.equal(valorNoInstante(100, 250, 0, 450), 100);
    assert.equal(valorNoInstante(100, 250, 450, 450), 250);
    assert.equal(valorNoInstante(100, 250, 9_999, 450), 250);
  });

  it("desacelera: na metade do tempo já passou bem da metade do caminho", () => {
    const meio = valorNoInstante(0, 100, 225, 450);
    assert.ok(meio > 50 && meio < 100, `meio=${meio}`);
  });

  it("rola para baixo também (valor novo menor)", () => {
    const v = valorNoInstante(200, 100, 100, 450);
    assert.ok(v < 200 && v > 100);
  });

  it("duração zero = valor final direto", () => {
    assert.equal(valorNoInstante(0, 42, 0, 0), 42);
  });

  it("easeOutQuart fica entre 0 e 1 mesmo fora do intervalo", () => {
    assert.equal(easeOutQuart(-1), 0);
    assert.equal(easeOutQuart(2), 1);
  });
});

describe("1ª visita da sessão", () => {
  it("sem nada salvo, toda tela é 1ª visita", () => {
    assert.equal(ehPrimeiraVisita(null, "visao"), true);
  });

  it("depois de marcar, a mesma tela não é mais; outra continua sendo", () => {
    const salvo = marcarVista(null, "visao");
    assert.equal(ehPrimeiraVisita(salvo, "visao"), false);
    assert.equal(ehPrimeiraVisita(salvo, "leads"), true);
    assert.equal(ehPrimeiraVisita(marcarVista(salvo, "leads"), "visao"), false);
  });

  it("conteúdo inválido no sessionStorage não quebra (vira 1ª visita)", () => {
    assert.deepEqual(lerVistos("{quebrado"), {});
    assert.deepEqual(lerVistos("[1,2]"), {});
    assert.deepEqual(lerVistos("null"), {});
    assert.equal(ehPrimeiraVisita("{quebrado", "visao"), true);
  });
});

describe("inicioDaRolagem", () => {
  const base = { reduzirMovimento: false };

  it("1ª visita: conta de 0", () => {
    assert.equal(inicioDaRolagem({ ...base, anterior: null, atual: 214, primeiraVisita: true }), 0);
  });

  it("fora da 1ª visita: a montagem mostra direto (voltar à tela não reanima)", () => {
    assert.equal(inicioDaRolagem({ ...base, anterior: null, atual: 214, primeiraVisita: false }), null);
  });

  it("troca de período: rola do valor antigo, nunca do zero", () => {
    assert.equal(inicioDaRolagem({ ...base, anterior: 214, atual: 230, primeiraVisita: true }), 214);
  });

  it("valor igual: não anima", () => {
    assert.equal(inicioDaRolagem({ ...base, anterior: 214, atual: 214, primeiraVisita: false }), null);
  });

  it("menos movimento: sempre direto", () => {
    assert.equal(inicioDaRolagem({ reduzirMovimento: true, anterior: null, atual: 214, primeiraVisita: true }), null);
    assert.equal(inicioDaRolagem({ reduzirMovimento: true, anterior: 100, atual: 214, primeiraVisita: false }), null);
  });

  it("1ª visita com valor 0 não anima (nada a contar)", () => {
    assert.equal(inicioDaRolagem({ ...base, anterior: null, atual: 0, primeiraVisita: true }), null);
  });
});
