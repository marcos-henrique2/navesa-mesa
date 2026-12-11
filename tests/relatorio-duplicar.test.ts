import { test } from "node:test";
import assert from "node:assert/strict";
import { emLotes, marcacoesCopiaveis, nomeCopia } from "../src/lib/relatorios/duplicar";
import type { CarroManual } from "../src/lib/relatorios/membros";

test("nomeCopia: '(cópia)' e depois '(cópia 2)', sem caixa nem espaços", () => {
  assert.equal(nomeCopia("Pátio Aeroporto", []), "Pátio Aeroporto (cópia)");
  assert.equal(nomeCopia("Pátio Aeroporto", ["  pátio aeroporto (CÓPIA) "]), "Pátio Aeroporto (cópia 2)");
  assert.equal(nomeCopia("X", ["X (cópia)", "X (cópia 2)", "x (cópia 3)"]), "X (cópia 4)");
});

test("marcacoesCopiaveis: só carros ainda no estoque", () => {
  const m = (chassi: string, acao: "incluir" | "ocultar"): CarroManual => ({ chassi, acao, placa: null, atualizado_em: "", atualizado_por: null });
  const r = marcacoesCopiaveis([m("A", "incluir"), m("B", "ocultar"), m("C", "incluir")], new Set(["A", "B"]));
  assert.deepEqual(r.map((x) => x.chassi), ["A", "B"]);
});

test("emLotes: paraleliza por lote, conta falhas e não para no 1º erro", async () => {
  let ativos = 0, pico = 0;
  const feitos: number[] = [];
  const falhas = await emLotes([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
    ativos++;
    pico = Math.max(pico, ativos);
    await new Promise((r) => setTimeout(r, 1));
    ativos--;
    if (n % 3 === 0) throw new Error("check_violation");
    feitos.push(n);
  });
  assert.equal(falhas, 2);
  assert.equal(pico, 3);
  assert.deepEqual(feitos.sort(), [1, 2, 4, 5, 7]);
});
