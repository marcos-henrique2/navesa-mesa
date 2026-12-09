/**
 * Guarda estática da migration 057 (Mesa de Precificação, Fatia 1).
 *
 * Não executa SQL (o repo não tem Postgres em teste); confere invariantes de desenho
 * que uma edição futura poderia quebrar sem perceber. A validação executável foi feita
 * em PGlite (Postgres 17) no desenvolvimento: aplicar 2x, RPCs idempotentes, guardas,
 * RLS e grants de anon/authenticated/cerebro_leitor.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const sql = readFileSync(
  join(process.cwd(), "supabase", "migrations", "057_mesa_precificacao.sql"),
  "utf8",
);
// Sem comentários de linha, para as buscas não casarem com a documentação do arquivo.
const codigo = sql
  .split("\n")
  .map((l) => l.replace(/--.*$/, ""))
  .join("\n")
  .toLowerCase();

const TABELAS = [
  "mesa_rodada",
  "mesa_rodada_item",
  "mesa_upload",
  "mesa_decisao",
  "mesa_conferencia",
  "mesa_conferencia_item",
];

const RPCS = [
  "mesa_criar_rodada",
  "mesa_aplicar_decisoes",
  "mesa_marcar_publicado",
  "mesa_registrar_conferencia",
  "mesa_explicar_divergencia",
  "mesa_cancelar_rodada",
  "mesa_excluir_rodada",
];

test("057: cria as 6 tabelas de forma idempotente", () => {
  for (const t of TABELAS) {
    assert.ok(codigo.includes(`create table if not exists public.${t} (`), t);
  }
});

test("057: nenhuma FK nem cascata a partir de repasses/veiculos", () => {
  assert.doesNotMatch(codigo, /references\s+public\.(repasses|veiculos|estoque_snapshots)/);
  assert.doesNotMatch(codigo, /references\s+(repasses|veiculos|estoque_snapshots)/);
  assert.doesNotMatch(codigo, /on delete cascade/);
});

test("057: RPCs existem, são SECURITY INVOKER e nada é SECURITY DEFINER", () => {
  for (const f of RPCS) {
    assert.ok(codigo.includes(`create or replace function public.${f}(`), f);
  }
  assert.doesNotMatch(codigo, /security definer/);
});

test("057: dinheiro em numeric(12,2), nunca real/double/float", () => {
  assert.doesNotMatch(codigo, /\b(real|double precision|float\d?)\b/);
  for (const col of ["valor_minimo", "valor_compre_por", "custo_real", "aa_valor_minimo"]) {
    assert.match(codigo, new RegExp(`\\b${col}\\s+numeric\\(12,2\\)`), col);
  }
});

test("057: instantes em timestamptz (sem timestamp sem fuso)", () => {
  assert.doesNotMatch(codigo, /\btimestamp\b(?!tz)/);
});

test("057: uma decisão vigente por item (UNIQUE parcial)", () => {
  assert.match(
    codigo,
    /create unique index if not exists uq_mesa_decisao_vigente\s+on public\.mesa_decisao \(item_id\) where vigente/,
  );
});

test("057: RLS no padrão da 054 em todas as tabelas", () => {
  assert.ok(codigo.includes("enable row level security"));
  assert.ok(codigo.includes("(select auth.uid()) is not null"));
  for (const t of TABELAS) {
    assert.ok(sql.includes(`'${t}'`), `${t} no laço de RLS/grants`);
  }
});

test("057: cerebro_leitor só lê (SELECT + policy), nunca escreve nem executa RPC", () => {
  assert.ok(codigo.includes("grant select on table public.%i to cerebro_leitor"));
  assert.ok(codigo.includes('for select to cerebro_leitor using (true)'));
  assert.doesNotMatch(codigo, /grant\s+(insert|update|delete|all|execute)[^;]*to\s+cerebro_leitor/);
});

test("057: anon sem acesso e sem TRUNCATE para authenticated", () => {
  assert.ok(codigo.includes("revoke all on table public.%i from public, anon, authenticated"));
  assert.doesNotMatch(codigo, /grant[^;]*truncate/);
  assert.doesNotMatch(codigo, /grant[^;]*to[^;]*\banon\b/);
});

test("057: idempotência das RPCs por chave", () => {
  assert.ok(codigo.includes("on conflict (chave_idempotencia) do nothing"));
  assert.ok(codigo.includes("constraint mesa_upload_chave_uniq      unique (chave_idempotencia)"));
  assert.ok(codigo.includes("on conflict (rodada_id, arquivo_sha256) do nothing"));
});
