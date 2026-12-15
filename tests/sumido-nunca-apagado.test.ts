/**
 * Sumido nunca é apagado automaticamente nem em lote (GLOSSARY.md "Sumido",
 * docs/adr/0001-sumido-nunca-apagado-automaticamente.md, migration 062).
 *
 * Em agosto/2026 a placa PRD2189 sumiu do banco: o painel "Saíram do Auto
 * Avaliar" tinha "Remover" em lote, que fazia DELETE em `repasses` e levava
 * gastos e interessados por CASCADE. Estes testes travam o fluxo de Sumidos:
 *   - regras puras (`src/lib/repasses/sumido.ts`);
 *   - guarda estática do painel e das queries (o repo não tem Postgres em teste,
 *     mesmo padrão de `tests/mesa-migration-057.test.ts`).
 *
 * `node --import tsx --test tests/*.test.ts`
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import {
  aguardandoConferencia,
  foiSinalizadoSumido,
  separarLoteParaRemocao,
} from "@/lib/repasses/sumido";

const raiz = process.cwd();
const ler = (...p: string[]) => readFileSync(join(raiz, ...p), "utf8");

/** Tira comentários de bloco e de linha, para as buscas não casarem com a documentação. */
function semComentariosTs(texto: string): string {
  return texto.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}
function semComentariosSql(texto: string): string {
  return texto
    .split(/\r?\n/)
    .map((l) => l.replace(/--.*/, ""))
    .join("\n")
    .toLowerCase();
}

/** Corpo de uma `export async function nome(` até a próxima `export ` no topo. */
function corpoDaFuncao(fonte: string, nome: string): string {
  const ini = fonte.indexOf(`export async function ${nome}(`);
  assert.notEqual(ini, -1, `${nome} não encontrada`);
  const fim = fonte.indexOf("\nexport ", ini + 1);
  return fonte.slice(ini, fim === -1 ? undefined : fim);
}

function arquivosTs(dir: string): string[] {
  const out: string[] = [];
  for (const nome of readdirSync(dir)) {
    const p = join(dir, nome);
    if (statSync(p).isDirectory()) out.push(...arquivosTs(p));
    else if (/\.tsx?$/.test(nome)) out.push(p);
  }
  return out;
}

describe("regras puras de Sumido", () => {
  it("sinalizado = sumido_em preenchido; ausente ou null não é Sumido", () => {
    assert.equal(foiSinalizadoSumido({ sumido_em: "2026-12-15T12:00:00Z" }), true);
    assert.equal(foiSinalizadoSumido({ sumido_em: null }), false);
    assert.equal(foiSinalizadoSumido({}), false);
  });

  it("aguarda conferência só enquanto está em status de anúncio", () => {
    const em = "2026-12-15T12:00:00Z";
    assert.equal(aguardandoConferencia({ sumido_em: em, status: "subido" }), true);
    assert.equal(aguardandoConferencia({ sumido_em: em, status: "marcado" }), true);
    assert.equal(aguardandoConferencia({ sumido_em: em, status: "vendido" }), false);
    assert.equal(aguardandoConferencia({ sumido_em: em, status: "nao_vendido" }), false);
    assert.equal(aguardandoConferencia({ sumido_em: null, status: "subido" }), false);
  });

  it("lote de remoção separa todo Sumido, mesmo já vendido", () => {
    const itens = [
      { id: 1, sumido_em: null },
      { id: 2, sumido_em: "2026-12-15T12:00:00Z" },
      { id: 3 },
      { id: 4, sumido_em: "2026-08-12T12:00:00Z" },
    ];
    const { removiveis, sumidos } = separarLoteParaRemocao(itens);
    assert.deepEqual(removiveis.map((r) => r.id), [1, 3]);
    assert.deepEqual(sumidos.map((r) => r.id), [2, 4]);
  });
});

describe("fluxo de Sumidos não apaga repasse", () => {
  const painel = semComentariosTs(ler("src", "components", "repasses", "SumidosDoArquivoPainel.tsx"));

  it("o painel de Sumidos não chama nenhuma exclusão", () => {
    assert.doesNotMatch(painel, /deleteRepasses?\b/);
    // Nem acesso direto ao Supabase: toda gravação passa pelas queries travadas abaixo.
    assert.doesNotMatch(painel, /getSupabase|\.from\(\s*["']repasses["']/);
  });

  it("o painel sinaliza em vez de remover", () => {
    assert.match(painel, /\bsinalizarSumidos\(/);
    assert.doesNotMatch(painel, />\s*Remover\b/);
  });

  it("só o /repasses importa as funções de exclusão de repasse", () => {
    const quem = arquivosTs(join(raiz, "src"))
      .filter((p) => !p.endsWith(join("lib", "repasses", "queries.ts")))
      .filter((p) => /\bdeleteRepasses?\b/.test(semComentariosTs(readFileSync(p, "utf8"))))
      .map((p) => relative(raiz, p).replace(/\\/g, "/"));
    assert.deepEqual(quem, ["src/components/repasses/RepassesLista.tsx"]);
  });

  it("o /repasses recusa lote com Sumido antes de chamar deleteRepasses", () => {
    const lista = semComentariosTs(ler("src", "components", "repasses", "RepassesLista.tsx"));
    const ini = lista.indexOf("async function handleRemoverBulk(");
    assert.notEqual(ini, -1);
    const corpo = lista.slice(ini, lista.indexOf("\n  }\n", ini));
    const guarda = corpo.indexOf("separarLoteParaRemocao(");
    const exclusao = corpo.indexOf("deleteRepasses(");
    assert.ok(guarda !== -1 && exclusao !== -1 && guarda < exclusao);
  });

  it("o /repasses só tira do mapa global os ids que o banco apagou e avisa quem sobrou", () => {
    const lista = semComentariosTs(ler("src", "components", "repasses", "RepassesLista.tsx"));
    const ini = lista.indexOf("async function handleRemoverBulk(");
    const corpo = lista.slice(ini, lista.indexOf("\n  }\n", ini));
    assert.match(corpo, /const apagados = new Set\(await deleteRepasses\(ids\)\)/);
    assert.match(corpo, /if \(apagados\.has\(r\.id\)\) removerChassiEmRepasse\(r\.chassi\)/);
    // Nenhum laço que remova do mapa todos os selecionados sem conferir.
    assert.doesNotMatch(corpo, /for \(const chassi of/);
    assert.match(corpo, /foram removidos/);
    // O texto não manda "conferir um por um": Sumido vendido não tem "Conferido".
    assert.doesNotMatch(corpo, /um por um/);
    assert.match(corpo, /remoção unitária/);
  });

  it("o painel só marca na tela os Sumidos confirmados pelo banco", () => {
    const ini = painel.indexOf("async function sinalizarSelecionados(");
    const corpo = painel.slice(ini, painel.indexOf("\n  }\n", ini));
    assert.match(corpo, /const \{ sinalizados, jaEstavam, falharam \} = await sinalizarSumidos\(/);
    assert.match(corpo, /confirmados\.has\(r\.id\)/);
    // "já estavam" só aparece quando nada falhou.
    assert.match(corpo, /else if \(falharam\.length === 0\)/);
  });
});

describe("queries de repasse", () => {
  const queries = semComentariosTs(ler("src", "lib", "repasses", "queries.ts"));

  it("deleteRepasses nunca apaga Sumido (filtra sumido_em IS NULL)", () => {
    assert.match(corpoDaFuncao(queries, "deleteRepasses"), /\.is\("sumido_em", null\)/);
  });

  it("deleteRepasses devolve os ids apagados de fato", () => {
    const corpo = corpoDaFuncao(queries, "deleteRepasses");
    assert.match(corpo, /Promise<number\[\]>/);
    assert.match(corpo, /\.select\("id"\)/);
    assert.match(corpo, /\.map\(\(r\) => r\.id\)/);
  });

  it("sinalizarSumidos confere no banco quem não voltou e lança se nada foi gravado", () => {
    const corpo = corpoDaFuncao(queries, "sinalizarSumidos");
    assert.match(corpo, /\.select\("id, sumido_em"\)/);
    assert.match(corpo, /sinalizados\.length === 0 && jaEstavam\.length === 0/);
    assert.match(corpo, /throw new Error\(\s*"Nenhum carro foi sinalizado/);
  });

  it("limparSinalSumido trata retorno vazio como erro (RLS bloqueia em silêncio)", () => {
    const corpo = corpoDaFuncao(queries, "limparSinalSumido");
    assert.match(corpo, /\.select\("id"\)/);
    assert.match(corpo, /data\.length === 0/);
  });

  it("sinalizarSumidos só grava sumido_em: sem DELETE e sem mexer no status", () => {
    const corpo = corpoDaFuncao(queries, "sinalizarSumidos");
    assert.doesNotMatch(corpo, /\.delete\(/);
    assert.match(corpo, /\.update\(\{ sumido_em: /);
    assert.doesNotMatch(corpo, /status/);
  });

  it("limparSinalSumido só zera sumido_em", () => {
    const corpo = corpoDaFuncao(queries, "limparSinalSumido");
    assert.doesNotMatch(corpo, /\.delete\(/);
    assert.match(corpo, /\.update\(\{ sumido_em: null \}\)/);
  });
});

describe("migration 062", () => {
  const sql = semComentariosSql(ler("supabase", "migrations", "062_repasse_sumido_sinalizado.sql"));

  it("é aditiva e idempotente", () => {
    assert.match(sql, /add column if not exists sumido_em timestamptz/);
    assert.match(sql, /create index if not exists idx_repasses_sumido_em/);
    assert.doesNotMatch(sql, /\bdelete\b|\bdrop\b|\btruncate\b|\bupdate\b/);
  });
});
