import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { definicaoDoModal } from "../src/lib/relatorios/salvar-como";
import { validarEdicaoColunas, type ColunaPreenchivelSalva } from "../src/lib/relatorios/definicao";
import { comTempoLimite, criarUltimaRequisicao } from "../src/lib/relatorios/requisicao";

let seq = 0;
const gerarId = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;

const BRANCO = [
  { id: "b1", nome: "Valor mínimo" },
  { id: "b2", nome: "Qtd fotos" },
  { id: "b3", nome: "Observação" },
  { id: "b4", nome: "   " }, // sem nome: não vira coluna
];

function montar(formatos: Record<string, "moeda" | "numero" | "texto">) {
  return definicaoDoModal({
    colunasCatalogo: ["placa", "modelo", "loja"],
    colunasBranco: BRANCO,
    formatos,
    // tokens do modal: índice "branco:i" é entre as brancas COM nome
    ordem: ["col:placa", "col:modelo", "branco:2", "branco:0", "col:loja", "branco:1"],
    filtro: { versao: 1, patios: ["AEROPORTO", "OFICINA NAVESA AEROPORTO"] },
    modo: "automatico",
    gerarId,
  });
}

const pre = (d: ReturnType<typeof montar>) => d.colunas.filter((c): c is ColunaPreenchivelSalva => c.tipo === "preenchivel");

describe("Salvar como relatório: definição a partir do modal (R3)", () => {
  it("usa o tipo escolhido no passo de salvar para cada coluna em branco", () => {
    const d = montar({ b1: "moeda", b2: "numero", b3: "texto" });
    assert.deepEqual(pre(d).map((c) => [c.label, c.formato]), [
      ["Observação", "texto"],
      ["Valor mínimo", "moeda"],
      ["Qtd fotos", "numero"],
    ]);
  });

  it("tipo escolhido vence a sugestão pelo nome; sem escolha usa a sugestão", () => {
    const d = montar({ b1: "texto" });
    const porLabel = new Map(pre(d).map((c) => [c.label, c.formato]));
    assert.equal(porLabel.get("Valor mínimo"), "texto");
    assert.equal(porLabel.get("Observação"), "texto"); // sugerido
  });

  it("Loja (escolhida) 1ª e Placa 2ª, ordem do modal no resto; filtro multi-pátio e definição válida", () => {
    const d = montar({ b1: "moeda", b2: "numero", b3: "texto" });
    const ordem = d.colunas.map((c) => (c.tipo === "catalogo" ? c.key : c.label));
    assert.deepEqual(ordem, ["loja", "placa", "modelo", "Observação", "Valor mínimo", "Qtd fotos"]);
    assert.deepEqual(d.filtros.patios, ["AEROPORTO", "OFICINA NAVESA AEROPORTO"]);
    assert.deepEqual(validarEdicaoColunas(null, d), []);
  });
});

describe("corrida e tempo-limite da busca AA (R1/R2)", () => {
  it("só a requisição mais recente vale; cancelar invalida a em andamento", () => {
    const r = criarUltimaRequisicao();
    const a = r.nova();
    const b = r.nova();
    assert.equal(r.ehAtual(a), false);
    assert.equal(r.ehAtual(b), true);
    r.cancelar();
    assert.equal(r.ehAtual(b), false);
  });

  it("estoura o tempo → reserva (e avisa para abortar); erro → reserva; ok → valor", async () => {
    let abortou = false;
    const lenta = new Promise<string>((res) => setTimeout(() => res("tarde"), 50));
    assert.equal(await comTempoLimite(lenta, 5, "nbs", () => (abortou = true)), "nbs");
    assert.equal(abortou, true);
    assert.equal(await comTempoLimite(Promise.reject(new Error("x")), 50, "nbs"), "nbs");
    assert.equal(await comTempoLimite(Promise.resolve("aa"), 50, "nbs"), "aa");
  });
});
