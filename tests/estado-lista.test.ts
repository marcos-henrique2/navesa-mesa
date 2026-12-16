import { test } from "node:test";
import assert from "node:assert/strict";
import { estadoDaLista, mensagemDeErro } from "@/lib/ui/estado-lista";
import { cargaSuspeita, vendasSuspeitasAposRetry } from "@/lib/store/carga-suspeita";

// ─── estadoDaLista: falha de carga ≠ lista vazia ─────────────────────────────

test("falha de carga com lista zerada é ERRO, nunca vazio", () => {
  assert.equal(estadoDaLista({ carregando: false, erro: "fetch failed", total: 0, totalFiltrado: 0, temDadosAnteriores: false }), "erro");
});

test("primeira carga falhou: erro puro, mesmo que o estado tenha linhas", () => {
  assert.equal(estadoDaLista({ carregando: false, erro: "x", total: 12, totalFiltrado: 12, temDadosAnteriores: false }), "erro");
});

test("recarga falhou com dados anteriores: erro-com-dados (mantém a tela, nunca vazio)", () => {
  assert.equal(estadoDaLista({ carregando: false, erro: "x", total: 12, totalFiltrado: 12, temDadosAnteriores: true }), "erro-com-dados");
  assert.equal(estadoDaLista({ carregando: false, erro: "x", total: 12, totalFiltrado: 0, temDadosAnteriores: true }), "erro-com-dados");
  assert.equal(estadoDaLista({ carregando: false, erro: "x", total: 0, totalFiltrado: 0, temDadosAnteriores: true }), "erro-com-dados");
});

test("recarga bem-sucedida depois do erro volta ao estado normal", () => {
  assert.equal(estadoDaLista({ carregando: false, erro: null, total: 12, totalFiltrado: 12, temDadosAnteriores: true }), "ok");
  assert.equal(estadoDaLista({ carregando: false, erro: null, total: 0, totalFiltrado: 0, temDadosAnteriores: true }), "vazio");
});

test("erro com mensagem vazia continua sendo erro", () => {
  assert.equal(estadoDaLista({ carregando: false, erro: "", total: 0, totalFiltrado: 0, temDadosAnteriores: false }), "erro");
});

test("vazio só quando a carga deu certo e veio zero", () => {
  assert.equal(estadoDaLista({ carregando: false, erro: null, total: 0, totalFiltrado: 0, temDadosAnteriores: false }), "vazio");
});

test("dados escondidos pelo filtro é vazio-filtro, não vazio", () => {
  assert.equal(estadoDaLista({ carregando: false, erro: null, total: 5, totalFiltrado: 0, temDadosAnteriores: false }), "vazio-filtro");
});

test("com linhas é ok", () => {
  assert.equal(estadoDaLista({ carregando: false, erro: null, total: 5, totalFiltrado: 3, temDadosAnteriores: false }), "ok");
});

test("carregando vence tudo (inclui o 'Tentar de novo' em curso)", () => {
  assert.equal(estadoDaLista({ carregando: true, erro: "x", total: 0, totalFiltrado: 0, temDadosAnteriores: false }), "carregando");
  assert.equal(estadoDaLista({ carregando: true, erro: null, total: 0, totalFiltrado: 0, temDadosAnteriores: false }), "carregando");
});

test("mensagemDeErro lê Error, string e outros", () => {
  assert.equal(mensagemDeErro(new Error("falhou")), "falhou");
  assert.equal(mensagemDeErro("texto"), "texto");
  assert.equal(mensagemDeErro(42), "42");
});

// ─── Vendas: "carga falsa" do RLS ≠ zero vendas ──────────────────────────────

test("cargaSuspeita: vendas e custos zerados com estoque cheio", () => {
  assert.equal(cargaSuspeita({ vendas: 0, custos: 0, veiculos: 300 }), true);
  assert.equal(cargaSuspeita({ vendas: 0, custos: 0, veiculos: 0 }), false);
  assert.equal(cargaSuspeita({ vendas: 10, custos: 0, veiculos: 300 }), false);
  assert.equal(cargaSuspeita({ vendas: 0, custos: 4, veiculos: 300 }), false);
});

test("retry também vazio com estoque cheio → vendas suspeitas (erro, não vazio)", () => {
  assert.equal(
    vendasSuspeitasAposRetry({ vendas: 0, custos: 0, veiculos: 300 }, { vendas: 0, custos: 0 }),
    true,
  );
});

test("retry recuperou dados → não suspeito", () => {
  assert.equal(
    vendasSuspeitasAposRetry({ vendas: 0, custos: 0, veiculos: 300 }, { vendas: 120, custos: 0 }),
    false,
  );
  assert.equal(
    vendasSuspeitasAposRetry({ vendas: 0, custos: 0, veiculos: 300 }, { vendas: 0, custos: 8 }),
    false,
  );
});

test("carga normal não é suspeita (sem retry)", () => {
  assert.equal(vendasSuspeitasAposRetry({ vendas: 50, custos: 20, veiculos: 300 }, null), false);
});

test("banco realmente vazio (sem estoque) mostra o vazio de sempre", () => {
  assert.equal(vendasSuspeitasAposRetry({ vendas: 0, custos: 0, veiculos: 0 }, null), false);
});
