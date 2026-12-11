import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  aplicarRanking,
  ariaSort,
  compararValores,
  gravarOrdenacao,
  lerOrdenacao,
  ordenarPor,
  proximaOrdenacao,
  tipoPorFormato,
} from "../src/lib/relatorios/ordenacao";

type L = { id: string; v: string | number | null };
const ids = (xs: L[]) => xs.map((x) => x.id).join(",");

describe("ordenar como no Excel", () => {
  it("ciclo do clique: crescente → decrescente → padrão; outra coluna recomeça crescente", () => {
    const a = proximaOrdenacao(null, "col:km");
    assert.deepEqual(a, { coluna: "col:km", dir: "asc" });
    const b = proximaOrdenacao(a, "col:km");
    assert.deepEqual(b, { coluna: "col:km", dir: "desc" });
    assert.equal(proximaOrdenacao(b, "col:km"), null);
    assert.deepEqual(proximaOrdenacao(b, "pre:x"), { coluna: "pre:x", dir: "asc" });
    assert.equal(ariaSort(a, "col:km"), "ascending");
    assert.equal(ariaSort(b, "col:km"), "descending");
    assert.equal(ariaSort(b, "col:placa"), "none");
  });

  it("números como número (não '10' < '9'), vazios no fim nas duas direções", () => {
    const xs: L[] = [
      { id: "a", v: 10 },
      { id: "b", v: null },
      { id: "c", v: 9 },
      { id: "d", v: 152000.5 },
      { id: "e", v: "" },
      { id: "f", v: 0 },
    ];
    assert.equal(ids(ordenarPor(xs, (x) => x.v, "numero", "asc")), "f,c,a,d,b,e");
    assert.equal(ids(ordenarPor(xs, (x) => x.v, "numero", "desc")), "d,a,c,f,b,e");
  });

  it("texto pt-BR: sem caixa/acento, números dentro do texto em ordem natural, '—' é vazio", () => {
    const xs: L[] = [
      { id: "1", v: "Ônix" },
      { id: "2", v: "onix" },
      { id: "3", v: "Ranger" },
      { id: "4", v: "—" },
      { id: "5", v: "Amarok" },
      { id: "6", v: "Pátio 10" },
      { id: "7", v: "Pátio 2" },
    ];
    // "Ônix" e "onix" empatam (sensitivity base) → mantém a ordem original (estável).
    assert.equal(ids(ordenarPor(xs, (x) => x.v, "texto", "asc")), "5,1,2,7,6,3,4");
    assert.equal(ids(ordenarPor(xs, (x) => x.v, "texto", "desc")), "3,6,7,1,2,5,4");
  });

  it("datas como data (ISO com fuso), vazio no fim", () => {
    const xs: L[] = [
      { id: "x", v: "2026-12-11T14:02:00-03:00" },
      { id: "y", v: "2026-12-11T16:00:00Z" }, // 13:00 em Brasília: antes de x
      { id: "z", v: null },
      { id: "w", v: "2026-12-09T08:00:00-03:00" },
    ];
    assert.equal(ids(ordenarPor(xs, (x) => x.v, "data", "asc")), "w,y,x,z");
    assert.equal(ids(ordenarPor(xs, (x) => x.v, "data", "desc")), "x,y,w,z");
  });

  it("estável: empates mantêm a ordem padrão e a entrada não é alterada", () => {
    const xs: L[] = [
      { id: "a", v: 1 },
      { id: "b", v: 1 },
      { id: "c", v: 0 },
      { id: "d", v: 1 },
    ];
    const antes = ids(xs);
    assert.equal(ids(ordenarPor(xs, (x) => x.v, "numero", "asc")), "c,a,b,d");
    assert.equal(ids(ordenarPor(xs, (x) => x.v, "numero", "desc")), "a,b,d,c");
    assert.equal(ids(xs), antes);
  });

  it("tipo pelo formato da coluna", () => {
    assert.equal(tipoPorFormato("moeda"), "numero");
    assert.equal(tipoPorFormato("km"), "numero");
    assert.equal(tipoPorFormato("ano"), "numero");
    assert.equal(tipoPorFormato("numero"), "numero");
    assert.equal(tipoPorFormato("texto"), "texto");
    assert.equal(compararValores("150000", 9000, "numero", "asc") > 0, true);
  });

  it("ranking congelado: edição não muda a posição; carro novo vai para o fim", () => {
    const xs: L[] = [{ id: "a", v: 3 }, { id: "b", v: 1 }, { id: "c", v: 2 }];
    const ranking = new Map(ordenarPor(xs, (x) => x.v, "numero", "asc").map((x, i) => [x.id, i]));
    // "b" foi editado para 99 depois de ordenar: continua no topo até reordenar.
    const editado = xs.map((x) => (x.id === "b" ? { ...x, v: 99 } : x));
    assert.equal(ids(aplicarRanking([...editado, { id: "novo", v: 0 }], (x) => x.id, ranking)), "b,c,a,novo");
    assert.equal(ids(aplicarRanking(xs, (x) => x.id, null)), "a,b,c");
  });

  it("persistência: grava/lê e recusa lixo", () => {
    assert.deepEqual(lerOrdenacao(gravarOrdenacao({ coluna: "pre:abc", dir: "desc" })), { coluna: "pre:abc", dir: "desc" });
    assert.deepEqual(lerOrdenacao(gravarOrdenacao({ coluna: "ultima", dir: "asc" })), { coluna: "ultima", dir: "asc" });
    assert.equal(gravarOrdenacao(null), null);
    assert.equal(lerOrdenacao(null), null);
    assert.equal(lerOrdenacao("{"), null);
    assert.equal(lerOrdenacao(JSON.stringify({ coluna: "x", dir: "asc" })), null);
    assert.equal(lerOrdenacao(JSON.stringify({ coluna: "col:km", dir: "up" })), null);
  });
});
