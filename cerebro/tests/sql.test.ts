/**
 * consulta_sql (doc cerebro-servidor §3.1) e catálogo × grants da 051.
 * O banco é falso: o teste confere a SEQUÊNCIA de comandos (transação read-only, timeouts,
 * EXPLAIN, rollback) e as recusas legíveis. A barreira real (role, grants) é do Postgres.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ErroSql, SQL_MAX_BYTES, SQL_MAX_LINHAS, executarConsultaSegura, relacoesDoPlano, sqlColunas, sqlEmbrulhado, validarFormaSql,
  type ClienteSql, type DepsSql,
} from "@cerebro/data/sql-seguro";
import { CATALOGO, relacoesPermitidas } from "@cerebro/tools/catalogo-dados";
import { TOOLS } from "@cerebro/tools";
import { VENDAS_COLUNAS_CEREBRO } from "@/lib/data/mappers/vendas";
import { contexto, snapshotPadrao } from "./fixtures";

type Plano = { Plan: Record<string, unknown> }[];
const plano = (...rels: string[]): Plano => [{
  Plan: { "Node Type": "Hash Join", Plans: rels.map((r) => ({ "Node Type": "Seq Scan", "Relation Name": r, Schema: "public" })) },
}];

/** Cliente falso: registra comandos; `responder` decide o resultado de cada SQL. */
function clienteFalso(responder: (sql: string) => { rows: Record<string, unknown>[]; fields?: { name: string }[] } | Error) {
  const log: string[] = [];
  let liberado = 0;
  const cli: ClienteSql = {
    async query(sql) {
      log.push(sql);
      const r = responder(sql);
      if (r instanceof Error) throw r;
      return r;
    },
    release() { liberado++; },
  };
  const deps: DepsSql = { conectar: async () => cli, permitidas: relacoesPermitidas() };
  return { log, deps, liberados: () => liberado };
}

const erroPg = (code: string, message = "erro") => Object.assign(new Error(message), { code });

/** Linhas no formato do SELECT embrulhado (sqlEmbrulhado): {j: json da linha, n: bytes, cortada}. */
const embrulhadas = (linhas: Record<string, unknown>[]) =>
  linhas.map((l) => { const j = JSON.stringify(l); return { j, n: String(Buffer.byteLength(j)), cortada: false }; });

const EMBRULHO = "select j, n, cortada from (";
const SONDA = "select * from (";
const campos = (nomes: string[]) => ({ rows: [], fields: nomes.map((name) => ({ name })) });

function padrao(planoRels: string[], linhas: Record<string, unknown>[] = [{ n: 1 }]) {
  return (sql: string) => {
    if (sql.startsWith("EXPLAIN (VERBOSE, FORMAT JSON) ")) return { rows: [{ "QUERY PLAN": plano(...planoRels) }] };
    if (sql.startsWith(EMBRULHO)) return { rows: embrulhadas(linhas) };
    if (sql.startsWith(SONDA)) return campos(Object.keys(linhas[0] ?? { n: 1 }));
    return { rows: [] };
  };
}

async function recusa(p: Promise<unknown>): Promise<ErroSql> {
  try {
    await p;
  } catch (e) {
    assert.ok(e instanceof ErroSql, `esperava ErroSql, veio ${String(e)}`);
    return e;
  }
  assert.fail("devia recusar");
}

// ───── forma ─────

test("sql: escrita, DDL e comandos de sessão são recusados ANTES de conectar", async () => {
  const casos = [
    "insert into vendas (id) values (1)",
    "update vendas set valor_venda = 0",
    "delete from vendas",
    "drop table vendas",
    "truncate vendas",
    "with x as (delete from vendas returning *) select * from x",
    "select * into tmp from vendas",
    "create table x (a int)",
    "grant select on vendas to public",
    "set role postgres",
    "copy vendas to '/tmp/x'",
    "select * from vendas for update",
    "call algo()",
    "do $$ begin end $$",
    "explain analyze select 1",
  ];
  for (const sql of casos) {
    let conectou = false;
    const deps: DepsSql = { conectar: async () => { conectou = true; throw new Error("não devia conectar"); }, permitidas: new Set() };
    const e = await recusa(executarConsultaSegura(deps, sql));
    assert.match(e.codigo, /^sql_(proibido|nao_select)$/, sql);
    assert.equal(conectou, false, sql);
  }
});

test("sql: vários comandos (; no meio) recusados; ';' só no fim é tolerado; ';' dentro de texto não conta", () => {
  assert.throws(() => validarFormaSql("select 1; drop table vendas"), (e: ErroSql) => e.codigo === "sql_varios_comandos");
  assert.throws(() => validarFormaSql("select 1;select 2"), (e: ErroSql) => e.codigo === "sql_varios_comandos");
  assert.equal(validarFormaSql("select 1;  "), "select 1");
  assert.equal(validarFormaSql("select ';drop' as t"), "select ';drop' as t");
  assert.equal(validarFormaSql("select 1 -- ; drop\n"), "select 1 -- ; drop");
});

test("sql: funções perigosas (pg_sleep, lo_*, dblink, set_config) recusadas com mensagem legível", () => {
  for (const sql of ["select pg_sleep(30)", "select lo_import('x')", "select dblink('x','y')", "select set_config('a','b',false)", "select PG_SLEEP (1)"]) {
    assert.throws(() => validarFormaSql(sql), (e: ErroSql) => e.codigo === "sql_proibido" && /não permitid/.test(e.message), sql);
  }
  // nome de coluna/texto parecido não dispara
  assert.ok(validarFormaSql("select 'pg_sleep(1)' as texto, placa from vendas"));
});

test("sql: palavra proibida dentro de literal ou identificador entre aspas não bloqueia leitura legítima", () => {
  assert.ok(validarFormaSql("select count(*) from vendas where modelo ilike '%update%'"));
  assert.ok(validarFormaSql(`select placa as "delete" from vendas`));
  assert.throws(() => validarFormaSql("select $x$ a $x$"), (e: ErroSql) => e.codigo === "sql_proibido");
});

// ───── execução ─────

test("sql: sequência BEGIN READ ONLY → SET LOCAL timeouts → EXPLAIN → SELECT embrulhado com LIMIT → ROLLBACK → release", async () => {
  const f = clienteFalso(padrao(["vendas"], [{ placa: "A", qt: 1 }]));
  const r = await executarConsultaSegura(f.deps, "select placa, count(*) as qt from vendas group by placa;");
  assert.deepEqual(f.log, [
    "BEGIN READ ONLY",
    "SET LOCAL statement_timeout = '8s'",
    "SET LOCAL lock_timeout = '1s'",
    "EXPLAIN (VERBOSE, FORMAT JSON) select placa, count(*) as qt from vendas group by placa",
    sqlColunas("select placa, count(*) as qt from vendas group by placa"),
    sqlEmbrulhado("select placa, count(*) as qt from vendas group by placa", SQL_MAX_LINHAS, SQL_MAX_BYTES),
    "ROLLBACK",
  ]);
  assert.equal(f.liberados(), 1);
  assert.equal(r.origem, "sql_bruto");
  assert.deepEqual(r.colunas, ["placa", "qt"]);
  assert.equal(r.truncado, false);
});

test("sql: tabela fora do catálogo (leads, auth.users, custos_estoque_detalhado) recusada pelo plano; nada é executado", async () => {
  for (const rel of ["leads", "custos_estoque_detalhado", "usuarios"]) {
    const f = clienteFalso(padrao(["vendas", rel]));
    const e = await recusa(executarConsultaSegura(f.deps, `select * from vendas join ${rel} on true`));
    assert.equal(e.codigo, "tabela_nao_permitida");
    assert.match(e.message, new RegExp(rel));
    assert.ok(!f.log.some((s) => s.startsWith(EMBRULHO)), "SELECT não podia rodar");
    assert.equal(f.log.at(-1), "ROLLBACK");
    assert.equal(f.liberados(), 1);
  }
  const fora = clienteFalso((sql) => sql.startsWith("EXPLAIN")
    ? { rows: [{ "QUERY PLAN": [{ Plan: { "Relation Name": "users", Schema: "auth" } }] }] }
    : { rows: [] });
  const e = await recusa(executarConsultaSegura(fora.deps, "select * from auth.users"));
  assert.equal(e.codigo, "tabela_nao_permitida");
  assert.match(e.message, /auth\.users/);
});

test("sql: coluna sem GRANT (cliente_nome) → 42501 vira sem_permissao legível", async () => {
  const f = clienteFalso((sql) => (sql.startsWith("EXPLAIN") ? erroPg("42501", "permission denied for table vendas") : { rows: [] }));
  const e = await recusa(executarConsultaSegura(f.deps, "select cliente_nome from vendas"));
  assert.equal(e.codigo, "sem_permissao");
  assert.match(e.message, /dados pessoais/);
  assert.equal(f.log.at(-1), "ROLLBACK");
});

test("sql: consulta lenta (57014 statement_timeout) vira consulta_lenta e a conexão volta ao pool", async () => {
  const f = clienteFalso((sql) => {
    if (sql.startsWith("EXPLAIN")) return { rows: [{ "QUERY PLAN": plano("vendas") }] };
    if (sql.startsWith(EMBRULHO)) return erroPg("57014", "canceling statement due to statement timeout");
    return { rows: [] };
  });
  const e = await recusa(executarConsultaSegura(f.deps, "select * from vendas v1, vendas v2"));
  assert.equal(e.codigo, "consulta_lenta");
  assert.match(e.message, /8s/);
  assert.equal(f.log.at(-1), "ROLLBACK");
  assert.equal(f.liberados(), 1);
});

test("sql: escrita que escapasse da forma é barrada pelo banco read-only (25006 → sql_proibido)", async () => {
  const f = clienteFalso((sql) => (sql.startsWith("EXPLAIN") ? erroPg("25006", "cannot execute in a read-only transaction") : { rows: [] }));
  const e = await recusa(executarConsultaSegura(f.deps, "select nextval('x')"));
  assert.equal(e.codigo, "sql_proibido");
});

test("sql: 10 mil linhas → 500 + truncado (limite_linhas)", async () => {
  const muitas = Array.from({ length: 10_000 }, (_, i) => ({ i }));
  const f = clienteFalso(padrao(["vendas"], muitas));
  const r = await executarConsultaSegura(f.deps, "select id as i from vendas");
  assert.equal(r.qt_linhas, 500);
  assert.equal(r.linhas.length, 500);
  assert.equal(r.truncado, true);
  assert.equal(r.motivo_truncado, "limite_linhas");
});

test("sql: logs só com hash/tamanho/tempo/linhas (nunca o SQL nem os dados)", async () => {
  const logs: Record<string, unknown>[] = [];
  const f = clienteFalso(padrao(["vendas"], [{ placa: "SEGREDO1" }]));
  await executarConsultaSegura({ ...f.deps, log: (_m, c) => logs.push(c) }, "select placa from vendas where placa = 'SEGREDO1'");
  const texto = JSON.stringify(logs);
  assert.ok(!texto.includes("SEGREDO1"));
  assert.ok(!texto.includes("select"));
  assert.match(texto, /sqlHash/);
});

test("relacoesDoPlano: percorre Plans aninhados e InitPlan/SubPlan", () => {
  const p = [{ Plan: { Plans: [{ "Relation Name": "vendas", Schema: "public" }, { Plans: [{ "Relation Name": "lojas", Schema: "public" }] }] } }];
  assert.deepEqual(relacoesDoPlano(p).map((r) => r.nome).sort(), ["lojas", "vendas"]);
});

test("relacoesDoPlano: nó com Relation Name e sem Schema (plano sem VERBOSE) → recusa, nunca presume public", () => {
  assert.throws(() => relacoesDoPlano([{ Plan: { "Relation Name": "users" } }]), (e: ErroSql) => e.codigo === "tabela_nao_permitida");
});

test("sql: plano sem Schema → tabela_nao_permitida e o SELECT não roda", async () => {
  const f = clienteFalso((sql) => sql.startsWith("EXPLAIN")
    ? { rows: [{ "QUERY PLAN": [{ Plan: { "Relation Name": "users" } }] }] }
    : { rows: [] });
  const e = await recusa(executarConsultaSegura(f.deps, "select * from users"));
  assert.equal(e.codigo, "tabela_nao_permitida");
  assert.ok(!f.log.some((s) => s.startsWith(EMBRULHO)));
  const vazio = clienteFalso((sql) => (sql.startsWith("EXPLAIN") ? { rows: [] } : { rows: [] }));
  assert.equal((await recusa(executarConsultaSegura(vazio.deps, "select 1"))).codigo, "tabela_nao_permitida");
});

test("sql: função perigosa com nome entre aspas (\"pg_sleep\"(1)) e identificador U&\"…\" recusados", () => {
  for (const sql of [`select "pg_sleep"(1)`, `select "PG_SLEEP" (1)`, `select "lo_import"('x')`, `select "set_config"('a','b',false)`]) {
    assert.throws(() => validarFormaSql(sql), (e: ErroSql) => e.codigo === "sql_proibido", sql);
  }
  assert.throws(() => validarFormaSql(`select U&"\\0070g_sleep"(1)`), (e: ErroSql) => e.codigo === "sql_proibido");
  assert.throws(() => validarFormaSql(`select u&'\\0041' as x`), (e: ErroSql) => e.codigo === "sql_proibido");
  // identificador entre aspas comum continua valendo
  assert.ok(validarFormaSql(`select "placa", "valor_venda" as "pg_sleep" from vendas`));
});

test("sql: tamanho limitado no banco: embrulho com row_to_json + left + limit N+1 + acumulado", () => {
  const e = sqlEmbrulhado("select 1", 500, 200 * 1024);
  assert.match(e, /row_to_json\(consulta\)::text/);
  assert.match(e, /left\(t, 204800\)/);
  assert.match(e, /limit 501/);
  assert.match(e, /acumulado - n < 204800/);
  // teto por linha nunca passa de 1 MiB, mesmo com maxBytes maior (exportação)
  assert.match(sqlEmbrulhado("select 1", 100, 20 * 1024 * 1024), /left\(t, 1048576\)/);
});

test("sql: linha cortada no banco (célula gigante) → para com limite_bytes, mantém as anteriores", async () => {
  const f = clienteFalso((sql) => {
    if (sql.startsWith("EXPLAIN")) return { rows: [{ "QUERY PLAN": plano("vendas") }] };
    if (sql.startsWith(EMBRULHO)) return { rows: [...embrulhadas([{ a: 1 }]), { j: "{\"a\":\"xxxx", n: "99999999", cortada: true }] };
    return { rows: [] };
  });
  const r = await executarConsultaSegura(f.deps, "select a from vendas");
  assert.deepEqual(r.linhas, [{ a: 1 }]);
  assert.equal(r.truncado, true);
  assert.equal(r.motivo_truncado, "limite_bytes");
});

test("sql: colunas com o mesmo nome recusadas pedindo alias; o SELECT de dados não roda", async () => {
  const f = clienteFalso((sql) => {
    if (sql.startsWith("EXPLAIN")) return { rows: [{ "QUERY PLAN": plano("vendas") }] };
    if (sql.startsWith(SONDA)) return campos(["placa", "valor", "placa"]);
    return { rows: [] };
  });
  const e = await recusa(executarConsultaSegura(f.deps, "select v.placa, v.valor_venda as valor, w.placa from vendas v join vendas w on true"));
  assert.equal(e.codigo, "colunas_duplicadas");
  assert.match(e.message, /placa/);
  assert.match(e.message, /alias/);
  assert.ok(!f.log.some((s) => s.startsWith(EMBRULHO)));
  assert.equal(f.log.at(-1), "ROLLBACK");
});

test("sql: resultado vazio ainda devolve os nomes das colunas", async () => {
  const f = clienteFalso((sql) => {
    if (sql.startsWith("EXPLAIN")) return { rows: [{ "QUERY PLAN": plano("vendas") }] };
    if (sql.startsWith(SONDA)) return campos(["placa", "qt"]);
    return { rows: [] };
  });
  const r = await executarConsultaSegura(f.deps, "select placa, 1 as qt from vendas where false");
  assert.deepEqual(r.colunas, ["placa", "qt"]);
  assert.equal(r.qt_linhas, 0);
});

test("tool consulta_sql: payload bruto não é arredondado (1.23456 continua 1.23456)", async () => {
  const snap = await snapshotPadrao();
  const r = await TOOLS.consulta_sql.executar({ sql: "select 1" }, contexto(snap, {
    servicos: { sql: async () => ({ origem: "sql_bruto", colunas: ["v"], linhas: [{ v: 1.23456 }], qt_linhas: 1, truncado: false, motivo_truncado: null }) },
  })) as { linhas: { v: number }[] };
  assert.equal(r.linhas[0].v, 1.23456);
});

test("tool consulta_sql: ErroSql vira {erro, mensagem} e sucesso traz o aviso de margem canônica", async () => {
  const snap = await snapshotPadrao();
  const ok = await TOOLS.consulta_sql.executar({ sql: "select 1" }, contexto(snap, {
    servicos: { sql: async () => ({ origem: "sql_bruto", colunas: ["n"], linhas: [{ n: 1 }], qt_linhas: 1, truncado: false, motivo_truncado: null }) },
  })) as Record<string, unknown>;
  assert.equal(ok.origem, "sql_bruto");
  assert.match(String(ok.aviso), /vendas_periodo/);
  const erro = await TOOLS.consulta_sql.executar({ sql: "select 1" }, contexto(snap, {
    servicos: { sql: async () => { throw new ErroSql("consulta_lenta", "lenta"); } },
  })) as Record<string, unknown>;
  assert.deepEqual(erro, { erro: "consulta_lenta", mensagem: "lenta" });
  const sem = await TOOLS.consulta_sql.executar({ sql: "select 1" }, contexto(snap)) as Record<string, unknown>;
  assert.equal(sem.erro, "sql_indisponivel");
});

// ───── catálogo × grants ─────

const MIGRATIONS = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..", "supabase", "migrations");
const ler = (nome: string) => readFileSync(join(MIGRATIONS, nome), "utf8");

function grants() {
  const m051 = ler("051_cerebro_leitor.sql");
  const nomes = (bloco: string) => [...bloco.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
  const tabelaInteira = nomes(/tabelas text\[\] := array\[([\s\S]*?)\];/.exec(m051)?.[1] ?? "");
  const views = nomes(/foreach v in array array\[([^\]]*)\]/.exec(m051)?.[1] ?? "");
  const porColuna = new Map<string, string[]>();
  for (const m of m051.matchAll(/\('([a-z_]+)',\s*array\[([\s\S]*?)\]::text\[\],\s*array\[/g)) {
    porColuna.set(m[1], nomes(m[2]));
  }
  // 056: veiculos_origem virou view sobre veiculos_origem_cache (grant explícito à role).
  const m056 = ler("056_veiculos_origem_tabela.sql");
  const extra = /grant select on table public\.veiculos_origem_cache to cerebro_leitor/.test(m056) ? ["veiculos_origem_cache"] : [];
  return { inteiras: new Set([...tabelaInteira, ...views, ...extra]), porColuna };
}

test("catálogo × grants da 051/056: toda tabela/view do catálogo tem GRANT e toda coluna está na allowlist", () => {
  const g = grants();
  assert.ok(g.inteiras.has("veiculos") && g.porColuna.has("vendas"), "parser da 051 quebrou");
  for (const t of CATALOGO) {
    const cols = g.porColuna.get(t.nome);
    if (cols) {
      const fora = t.colunas.map((c) => c.nome).filter((c) => !cols.includes(c));
      assert.deepEqual(fora, [], `${t.nome}: colunas no catálogo sem GRANT: ${fora.join(", ")}`);
    } else {
      assert.ok(g.inteiras.has(t.nome), `${t.nome} sem GRANT na 051/056`);
    }
    for (const b of t.base ?? []) assert.ok(g.inteiras.has(b) || g.porColuna.has(b), `${t.nome}: base ${b} sem GRANT`);
  }
});

test("catálogo: PII e texto livre bloqueados na 051 nunca aparecem; custos_estoque_detalhado fora", () => {
  const vendas = CATALOGO.find((t) => t.nome === "vendas");
  assert.ok(vendas);
  const nomes = vendas.colunas.map((c) => c.nome);
  for (const pii of ["cliente_nome", "cliente_codigo", "vendedor_cpf", "renavam"]) assert.ok(!nomes.includes(pii), pii);
  assert.deepEqual([...nomes].sort(), [...VENDAS_COLUNAS_CEREBRO].sort());
  assert.ok(!CATALOGO.some((t) => t.nome === "custos_estoque_detalhado"));
  assert.ok(!CATALOGO.find((t) => t.nome === "cautelar")?.colunas.some((c) => c.nome === "observacao"));
  assert.ok(!CATALOGO.find((t) => t.nome === "sync_log")?.colunas.some((c) => c.nome === "erro_mensagem"));
  assert.ok(!relacoesPermitidas().has("custos_estoque_detalhado"));
});
