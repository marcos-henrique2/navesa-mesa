/**
 * `consulta_sql`: SQL livre SOMENTE LEITURA (doc cerebro-servidor §3.1).
 *
 * Camadas, da mais forte para a mais fraca:
 *   1. Banco: role `cerebro_leitor` (só SELECT, grants por coluna, sem SECURITY DEFINER,
 *      default_transaction_read_only, statement_timeout 15 s, connection limit 5; migration 051).
 *   2. Transação: BEGIN READ ONLY; SET LOCAL statement_timeout '8s'; SET LOCAL lock_timeout '1s';
 *      sempre ROLLBACK no fim. Pool próprio (max 2), separado do loader do cache.
 *   3. Allowlist de relações: EXPLAIN (VERBOSE, FORMAT JSON) antes de rodar; toda relação do plano tem
 *      de estar no catálogo (tools/catalogo-dados.ts). Erro legível para o modelo.
 *   4. Forma: um único SELECT/WITH, sem palavras de escrita/sessão nem funções perigosas.
 *      É conveniência para dar erro claro ANTES de tocar no banco; NÃO é a defesa.
 *
 * Tamanho: limitado NO BANCO (sqlEmbrulhado): até N+1 linhas (padrão 500), cada linha cortada em
 * left(json, teto) e no máximo 200 KB no total, com
 * `truncado`. Log: só hash e tamanho do SQL, duração e linhas (nunca o SQL nem o resultado).
 */
import { createHash } from "node:crypto";

export const SQL_TIMEOUT = "8s";
export const SQL_LOCK_TIMEOUT = "1s";
export const SQL_MAX_LINHAS = 500;
export const SQL_MAX_BYTES = 200 * 1024;
export const SQL_MAX_CHARS = 20_000;

export type LimitesSql = { maxLinhas?: number; maxBytes?: number };

export type ResultadoSql = {
  origem: "sql_bruto";
  colunas: string[];
  linhas: Record<string, unknown>[];
  qt_linhas: number;
  truncado: boolean;
  motivo_truncado: "limite_linhas" | "limite_bytes" | null;
};

export type CodigoErroSql =
  | "sql_vazio"
  | "sql_longo"
  | "sql_varios_comandos"
  | "sql_nao_select"
  | "sql_proibido"
  | "tabela_nao_permitida"
  | "sem_permissao"
  | "consulta_lenta"
  | "sql_invalido"
  | "colunas_duplicadas"
  | "sql_indisponivel";

export class ErroSql extends Error {
  constructor(readonly codigo: CodigoErroSql, mensagem: string) {
    super(mensagem);
    this.name = "ErroSql";
  }
}

/** Palavras que nunca aparecem fora de string num SELECT de leitura. */
const PALAVRAS_PROIBIDAS = [
  "insert", "update", "delete", "merge", "upsert", "truncate", "drop", "alter", "create", "grant", "revoke",
  "copy", "set", "reset", "do", "call", "listen", "notify", "unlisten", "vacuum", "analyze", "cluster",
  "reindex", "lock", "prepare", "execute", "deallocate", "discard", "begin", "commit", "rollback",
  "savepoint", "release", "refresh", "comment", "security", "load", "import", "into", "checkpoint",
];

/** Funções perigosas (prefixo). Os grants já bloqueiam; aqui o erro fica legível. */
const FUNCOES_PROIBIDAS = [
  "pg_sleep", "pg_read_file", "pg_read_binary_file", "pg_ls_dir", "pg_stat_file", "pg_file",
  "lo_", "dblink", "set_config", "pg_terminate_backend", "pg_cancel_backend", "pg_advisory",
  "pg_reload_conf", "pg_rotate_logfile", "pg_promote", "query_to_xml", "query_to_json", "xpath",
  "pg_notify", "txid_", "pg_logical", "pg_replication", "pg_switch_wal", "pg_create",
];

/**
 * Remove literais ('...', "...", $tag$...$tag$) e comentários, preservando o resto.
 * Literais viram `''` (para as checagens de palavra não casarem dentro de texto).
 * Identificador entre aspas vira `"q"` (modo "q", para as palavras proibidas não casarem com
 * um alias como "delete") ou o conteúdo em minúsculas SEM aspas (modo "conteudo", para a
 * checagem de funções pegar `"pg_sleep"(1)`). `U&"..."`/`U&'...'` (escapes Unicode, que
 * esconderiam um nome) são recusados.
 */
export function semLiteraisEComentarios(sql: string, identificadores: "q" | "conteudo" = "q"): string {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    const prox = sql[i + 1];
    if ((ch === "u" || ch === "U") && prox === "&" && (sql[i + 2] === '"' || sql[i + 2] === "'")) {
      throw new ErroSql("sql_proibido", "Texto/identificador com U& (escape Unicode) não é aceito.");
    }
    if (ch === "-" && prox === "-") {
      const fim = sql.indexOf("\n", i);
      i = fim < 0 ? sql.length : fim;
      out += " ";
      continue;
    }
    if (ch === "/" && prox === "*") {
      const fim = sql.indexOf("*/", i + 2);
      if (fim < 0) throw new ErroSql("sql_invalido", "Comentário /* sem fechamento.");
      i = fim + 2;
      out += " ";
      continue;
    }
    if (ch === "'") {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === "'" && sql[j + 1] === "'") { j += 2; continue; }
        if (sql[j] === "'") break;
        j++;
      }
      if (j >= sql.length) throw new ErroSql("sql_invalido", "Texto entre aspas simples sem fechamento.");
      out += "''";
      i = j + 1;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      let conteudo = "";
      while (j < sql.length) {
        if (sql[j] === '"' && sql[j + 1] === '"') { conteudo += '"'; j += 2; continue; }
        if (sql[j] === '"') break;
        conteudo += sql[j];
        j++;
      }
      if (j >= sql.length) throw new ErroSql("sql_invalido", "Identificador entre aspas duplas sem fechamento.");
      out += identificadores === "q" ? '"q"' : ` ${conteudo.toLowerCase()}`;
      i = j + 1;
      continue;
    }
    if (ch === "$" && /[A-Za-z_$]/.test(prox ?? "") && /^\$[A-Za-z_]*\$/.test(sql.slice(i))) {
      throw new ErroSql("sql_proibido", "Texto com $$ (dollar quoting) não é aceito; use aspas simples.");
    }
    out += ch;
    i++;
  }
  return out;
}

/**
 * Valida a FORMA do SQL (camada 4) e devolve o texto pronto para embrulhar: sem `;` final e
 * sem espaços nas pontas. Lança ErroSql com mensagem legível.
 */
export function validarFormaSql(sqlBruto: string): string {
  const sql = sqlBruto.trim().replace(/;\s*$/, "").trim();
  if (!sql) throw new ErroSql("sql_vazio", "SQL vazio.");
  if (sql.length > SQL_MAX_CHARS) throw new ErroSql("sql_longo", `SQL maior que ${SQL_MAX_CHARS} caracteres.`);
  const limpo = semLiteraisEComentarios(sql);
  if (limpo.includes(";")) throw new ErroSql("sql_varios_comandos", "Só um comando por consulta (sem ';' no meio).");
  if (limpo.includes("\\")) throw new ErroSql("sql_proibido", "Barra invertida (meta-comando) não é aceita.");
  const baixo = limpo.toLowerCase();
  const primeira = /^\s*\(*\s*([a-z]+)/.exec(baixo)?.[1];
  if (primeira !== "select" && primeira !== "with") {
    throw new ErroSql("sql_nao_select", "Só consultas de leitura: comece com SELECT ou WITH.");
  }
  for (const p of PALAVRAS_PROIBIDAS) {
    if (new RegExp(`\\b${p}\\b`).test(baixo)) {
      throw new ErroSql("sql_proibido", `Comando não permitido (${p.toUpperCase()}): o acesso é somente leitura.`);
    }
  }
  // Funções: com o conteúdo dos identificadores entre aspas ("pg_sleep"(1) = pg_sleep(1)).
  const comIdent = semLiteraisEComentarios(sql, "conteudo").toLowerCase();
  for (const f of FUNCOES_PROIBIDAS) {
    if (new RegExp(`\\b${f}[a-z_]*\\s*\\(`).test(comIdent)) throw new ErroSql("sql_proibido", `Função não permitida (${f}).`);
  }
  if (/\bfor\s+(no\s+key\s+)?(update|share|key\s+share)\b/.test(baixo)) {
    throw new ErroSql("sql_proibido", "Bloqueio de linhas (FOR UPDATE/SHARE) não é permitido.");
  }
  return sql;
}

/**
 * Relações (schema.tabela) tocadas por um plano `EXPLAIN (VERBOSE, FORMAT JSON)`.
 * O Postgres só põe "Schema" no nó com VERBOSE. Nó com "Relation Name" e sem "Schema" =
 * plano em formato inesperado → recusa (fail-closed), nunca presume `public`.
 */
export function relacoesDoPlano(plano: unknown): { schema: string; nome: string }[] {
  const out: { schema: string; nome: string }[] = [];
  const visitar = (n: unknown) => {
    if (Array.isArray(n)) { n.forEach(visitar); return; }
    if (!n || typeof n !== "object") return;
    const o = n as Record<string, unknown>;
    if (typeof o["Relation Name"] === "string") {
      if (typeof o["Schema"] !== "string") {
        throw new ErroSql("tabela_nao_permitida", "Não consegui conferir as tabelas da consulta (plano sem schema).");
      }
      out.push({ schema: o["Schema"], nome: o["Relation Name"] });
    }
    for (const v of Object.values(o)) if (v && typeof v === "object") visitar(v);
  };
  visitar(plano);
  return out;
}

/** Cliente mínimo (o PoolClient do `pg` satisfaz; os testes injetam um fake). */
export type ClienteSql = {
  query: (sql: string) => Promise<{ rows: Record<string, unknown>[]; fields?: { name: string }[] }>;
  release: (err?: Error | boolean) => void;
};

export type DepsSql = {
  conectar: () => Promise<ClienteSql>;
  permitidas: ReadonlySet<string>;
  log?: (msg: string, campos: Record<string, unknown>) => void;
};

/** Teto de uma linha (em caracteres de JSON) que sai do banco. */
export const SQL_MAX_LINHA_CHARS = 1024 * 1024;

/**
 * Embrulha o SQL para o TAMANHO ser limitado no banco, não no Node (célula gigante não
 * estoura a memória do serviço): cada linha volta como `row_to_json(...)::text` cortado em
 * `left(…, teto)` (json, não jsonb: mantém a ordem das colunas), com o tamanho real em bytes
 * e um acumulado; linhas depois de `maxBytes` nem saem do banco. O Node só confere e para.
 */
export function sqlEmbrulhado(sql: string, maxLinhas: number, maxBytes: number): string {
  const teto = Math.min(maxBytes, SQL_MAX_LINHA_CHARS);
  return [
    "select j, n, cortada from (",
    `  select left(t, ${teto}) as j, octet_length(t) as n, char_length(t) > ${teto} as cortada,`,
    "         sum(octet_length(t)) over (rows between unbounded preceding and current row) as acumulado",
    `  from (select row_to_json(consulta)::text as t from (${sql}\n) as consulta limit ${maxLinhas + 1}) as linhas`,
    `) as w where acumulado - n < ${maxBytes}`,
  ].join("\n");
}

/** Só os nomes/tipos das colunas (`fields`), sem trazer linha: vale mesmo para resultado vazio. */
export function sqlColunas(sql: string): string {
  return `select * from (${sql}\n) as consulta limit 0`;
}

/**
 * Nomes repetidos (ex.: `select v.placa, f.placa`) sumiriam no JSON da linha (a última
 * ganharia). Recusa com pedido de alias em vez de devolver dado errado.
 */
export function conferirColunas(nomes: string[]): void {
  const vistos = new Set<string>();
  const repetidos = new Set<string>();
  for (const n of nomes) (vistos.has(n) ? repetidos : vistos).add(n);
  if (repetidos.size) {
    const lista = [...repetidos].join(", ");
    throw new ErroSql("colunas_duplicadas", `A consulta devolve mais de uma coluna com o nome ${lista}. Dê um alias diferente a cada uma (ex.: v.placa as placa_venda, f.placa as placa_fipe).`);
  }
}

export function hashSql(sql: string): string {
  return createHash("sha256").update(sql, "utf8").digest("hex").slice(0, 12);
}

function erroDoBanco(err: unknown): ErroSql {
  const e = err as { code?: string; message?: string };
  if (e?.code === "57014") return new ErroSql("consulta_lenta", `Consulta passou de ${SQL_TIMEOUT} e foi cancelada. Filtre mais (período, loja) ou agregue.`);
  if (e?.code === "55P03") return new ErroSql("consulta_lenta", "Consulta esperou bloqueio e foi cancelada.");
  if (e?.code === "42501") return new ErroSql("sem_permissao", "Sem permissão para essa tabela/coluna (dados pessoais e tabelas internas não são acessíveis). Veja descrever_dados.");
  if (e?.code === "25006") return new ErroSql("sql_proibido", "Só leitura: o banco recusou a escrita.");
  // Erro de sintaxe/coluna inexistente: a mensagem do Postgres ajuda o modelo a corrigir
  // e não traz dado (só nomes do próprio SQL dele).
  const msg = typeof e?.message === "string" ? e.message.replace(/postgres(ql)?:\/\/\S+/gi, "***").slice(0, 300) : "erro desconhecido";
  return new ErroSql("sql_invalido", `O banco rejeitou a consulta: ${msg}`);
}

/**
 * Executa `sql` com todas as camadas. Lança ErroSql (mensagem legível) em qualquer recusa.
 */
export async function executarConsultaSegura(deps: DepsSql, sqlBruto: string, limites: LimitesSql = {}): Promise<ResultadoSql> {
  const sql = validarFormaSql(sqlBruto);
  const maxLinhas = limites.maxLinhas ?? SQL_MAX_LINHAS;
  const maxBytes = limites.maxBytes ?? SQL_MAX_BYTES;
  const t0 = Date.now();
  const cli = await deps.conectar();
  let falhou: Error | undefined;
  try {
    await cli.query("BEGIN READ ONLY");
    await cli.query(`SET LOCAL statement_timeout = '${SQL_TIMEOUT}'`);
    await cli.query(`SET LOCAL lock_timeout = '${SQL_LOCK_TIMEOUT}'`);

    let plano: unknown;
    try {
      plano = (await cli.query(`EXPLAIN (VERBOSE, FORMAT JSON) ${sql}`)).rows[0]?.["QUERY PLAN"];
    } catch (err) {
      throw erroDoBanco(err);
    }
    if (!Array.isArray(plano)) throw new ErroSql("tabela_nao_permitida", "Não consegui conferir as tabelas da consulta (plano vazio).");
    const fora = relacoesDoPlano(plano).filter((r) => r.schema !== "public" || !deps.permitidas.has(r.nome));
    if (fora.length > 0) {
      const nomes = [...new Set(fora.map((r) => (r.schema === "public" ? r.nome : `${r.schema}.${r.nome}`)))];
      throw new ErroSql("tabela_nao_permitida", `Tabela não liberada para consulta: ${nomes.join(", ")}. Veja descrever_dados.`);
    }

    let colunas: string[];
    let r: Awaited<ReturnType<ClienteSql["query"]>>;
    try {
      colunas = ((await cli.query(sqlColunas(sql))).fields ?? []).map((c) => c.name);
    } catch (err) {
      throw erroDoBanco(err);
    }
    conferirColunas(colunas);
    try {
      r = await cli.query(sqlEmbrulhado(sql, maxLinhas, maxBytes));
    } catch (err) {
      throw erroDoBanco(err);
    }

    const linhas: Record<string, unknown>[] = [];
    let bytes = 2;
    let motivo: ResultadoSql["motivo_truncado"] = null;
    for (const row of r.rows) {
      if (linhas.length >= maxLinhas) { motivo = "limite_linhas"; break; }
      const json = typeof row.j === "string" ? row.j : "{}";
      const tam = Number(row.n);
      // Linha cortada pelo left() no banco (célula gigante) ou acima do total: para aqui.
      if (row.cortada === true || !Number.isFinite(tam) || bytes + tam + 1 > maxBytes) { motivo = "limite_bytes"; break; }
      bytes += tam + 1;
      linhas.push(JSON.parse(json) as Record<string, unknown>);
    }
    deps.log?.("consulta_sql", { sqlHash: hashSql(sql), sqlChars: sql.length, ms: Date.now() - t0, linhas: linhas.length, truncado: motivo });
    return { origem: "sql_bruto", colunas, linhas, qt_linhas: linhas.length, truncado: motivo !== null, motivo_truncado: motivo };
  } catch (err) {
    falhou = err instanceof Error ? err : new Error(String(err));
    deps.log?.("consulta_sql recusada", {
      sqlHash: hashSql(sql), sqlChars: sql.length, ms: Date.now() - t0, codigo: err instanceof ErroSql ? err.codigo : "erro",
    });
    throw err instanceof ErroSql ? err : erroDoBanco(err);
  } finally {
    try {
      await cli.query("ROLLBACK");
      cli.release();
    } catch (e) {
      // Conexão em estado ruim: descarta em vez de devolver ao pool.
      cli.release(e instanceof Error ? e : falhou ?? true);
    }
  }
}
