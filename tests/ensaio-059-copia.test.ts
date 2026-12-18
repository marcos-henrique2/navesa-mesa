/**
 * Guarda estática do ensaio da 059 (acesso por perfil).
 *
 * O ensaio (supabase/ensaios/059_ensaio.sql) aplica a 059 duas vezes e o rollback duas
 * vezes a partir de CÓPIAS literais. Se a migration ou o rollback mudarem e a cópia não,
 * o ensaio passaria testando um SQL diferente do que vai para produção. Este teste confere
 * byte a byte.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ler = (...p: string[]) => readFileSync(join(process.cwd(), "supabase", ...p), "utf8");

const ensaio = ler("ensaios", "059_ensaio.sql");
const migration = ler("migrations", "059_rls_por_perfil.sql");
const rollback = ler("rollback", "059_rollback.sql");

function bloco(nome: string): string {
  const ini = `-- INÍCIO CÓPIA ${nome}\n`;
  const fim = `-- FIM CÓPIA ${nome}\n`;
  const i = ensaio.indexOf(ini);
  assert.ok(i >= 0, `marcador "${ini.trim()}" não encontrado no ensaio`);
  assert.equal(ensaio.indexOf(ini, i + 1), -1, `marcador "${ini.trim()}" repetido`);
  const j = ensaio.indexOf(fim, i);
  assert.ok(j > i, `marcador "${fim.trim()}" não encontrado depois do início`);
  return ensaio.slice(i + ini.length, j);
}

for (const n of [1, 2]) {
  test(`ensaio contém a 059 byte a byte (cópia ${n})`, () => {
    assert.equal(bloco(`059 (${n})`), migration);
  });
  test(`ensaio contém o rollback da 059 byte a byte (cópia ${n})`, () => {
    assert.equal(bloco(`ROLLBACK 059 (${n})`), rollback);
  });
}

test("ordem: 059 (1) → 059 (2) → rollback (1) → rollback (2) → relatório", () => {
  const pos = [
    "-- INÍCIO CÓPIA 059 (1)",
    "-- INÍCIO CÓPIA 059 (2)",
    "-- INÍCIO CÓPIA ROLLBACK 059 (1)",
    "-- INÍCIO CÓPIA ROLLBACK 059 (2)",
    "ENSAIO 059 — RESULTADO: %s PASSOU, %s FALHOU",
  ].map((m) => ensaio.indexOf(m));
  pos.forEach((p) => assert.ok(p >= 0));
  assert.deepEqual([...pos].sort((a, b) => a - b), pos);
});

test("arquivos sem CR (a cópia byte a byte depende de LF)", () => {
  for (const [nome, txt] of [["ensaio", ensaio], ["059", migration], ["rollback", rollback]] as const) {
    assert.equal(txt.includes("\r"), false, `${nome} tem \\r`);
  }
});

test("rollback não devolve anon incondicionalmente (063) nem TRUNCATE", () => {
  assert.doesNotMatch(rollback, /^grant execute on function [^\n]* to public, anon;/m);
  assert.match(rollback, /v_063 boolean/);
  assert.doesNotMatch(rollback, /grant\s+truncate/i);
});

test("a 059 não concede nada a anon", () => {
  assert.doesNotMatch(migration, /\bgrant\b[^;]*\bto\b[^;]*\banon\b/i);
});
