import { test } from "node:test";
import assert from "node:assert/strict";
import { LOTE_IMPORT_AA, planejarLotesAA } from "../src/lib/aa/lotes-import";
import type { LinhaAA } from "../src/lib/aa/parser-avaliacoes";

const linhas = (n: number): LinhaAA[] =>
  Array.from({ length: n }, (_, i) => ({ aa_id: i + 1, data_avaliacao: null, status: "UTILIZADO", placa: "ABC1D23", valor_avaliado: 1, valor_top_dealer: null }));
const SHA = "a".repeat(64);

test("arquivo de 1 lote: usa o sha do próprio arquivo (como antes)", () => {
  const l = planejarLotesAA("aval.xls", SHA, linhas(1300));
  assert.equal(l.length, 1);
  assert.equal(l[0]!.semente_sha, null);
  assert.equal(l[0]!.arquivo_nome, "aval.xls");
  assert.equal(l[0]!.linhas.length, 1300);
});

test("vários lotes: 2.000 por chamada, semente de sha estável por parte, nada perdido", () => {
  const l = planejarLotesAA("aval.xls", SHA, linhas(4500));
  assert.equal(LOTE_IMPORT_AA, 2000);
  assert.deepEqual(l.map((x) => x.linhas.length), [2000, 2000, 500]);
  assert.deepEqual(l.map((x) => x.semente_sha), [`${SHA}:1/3`, `${SHA}:2/3`, `${SHA}:3/3`]);
  assert.equal(l[2]!.arquivo_nome, "aval.xls (parte 3/3)");
  assert.equal(new Set(l.flatMap((x) => x.linhas.map((y) => y.aa_id))).size, 4500);
  assert.deepEqual(planejarLotesAA("aval.xls", SHA, linhas(4500)), l);
});
