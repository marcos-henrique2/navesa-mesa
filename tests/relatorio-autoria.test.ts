import { test } from "node:test";
import assert from "node:assert/strict";
import { iniciaisAutor, nomeAutor, quandoCurto } from "../src/lib/relatorios/autoria";
import { definirFormatoColunaBranco } from "../src/lib/export/colunas-branco";

const ctx = { meuId: "eu", nomes: new Map([["a", "Ana Paula Souza"], ["b", "Bruno"]]) };

test("nomeAutor: sistema, você, nome, outro admin", () => {
  assert.equal(nomeAutor(null, ctx), "Sistema");
  assert.equal(nomeAutor("eu", ctx), "Você");
  assert.equal(nomeAutor("a", ctx), "Ana Paula Souza");
  assert.equal(nomeAutor("x", ctx), "Outro admin");
});

test("iniciaisAutor", () => {
  assert.equal(iniciaisAutor("a", ctx), "AS");
  assert.equal(iniciaisAutor("b", ctx), "BR");
  assert.equal(iniciaisAutor("eu", ctx), "EU");
  assert.equal(iniciaisAutor("x", ctx), "OA");
  assert.equal(iniciaisAutor(null, ctx), "NB");
});

test("quandoCurto em horário de Brasília", () => {
  const agora = new Date("2026-12-11T15:00:00-03:00");
  assert.equal(quandoCurto("2026-12-11T14:02:00-03:00", agora), "14:02");
  assert.equal(quandoCurto("2026-12-10T09:05:00-03:00", agora), "ontem 09:05");
  assert.equal(quandoCurto("2026-12-08T23:30:00-03:00", agora), "08/12 23:30");
  assert.equal(quandoCurto("lixo", agora), "");
});

test("definirFormatoColunaBranco só muda a coluna pedida", () => {
  const lista = [{ id: "1", nome: "A" }, { id: "2", nome: "B" }];
  const r = definirFormatoColunaBranco(lista, "2", "texto");
  assert.equal(r[0].formato, undefined);
  assert.equal(r[1].formato, "texto");
});
