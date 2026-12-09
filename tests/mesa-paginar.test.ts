/**
 * H1 (QA da Fatia 1): o PostgREST corta cada resposta em `max-rows` (~1000)
 * mesmo com `.limit(5000)`. As leituras da mesa paginam com `.range()`.
 *
 * Usa o supabase-js REAL com fetch falso que imita o PostgREST: respeita
 * `offset`/`limit` da URL e nunca devolve mais que `max-rows` linhas.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { paginar } from "@/lib/mesa/paginar";

function clienteFalso(totalLinhas: number, maxRows: number) {
  const chamadas: URL[] = [];
  const linhas = Array.from({ length: totalLinhas }, (_, i) => ({ id: i + 1, item_id: i + 1 }));
  const fetchFalso: typeof fetch = async (input) => {
    const url = new URL(String(input));
    chamadas.push(url);
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number(url.searchParams.get("limit") ?? Infinity);
    const pagina = linhas.slice(offset, offset + Math.min(limit, maxRows));
    return new Response(JSON.stringify(pagina), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const sb = createClient("http://localhost:54321", "chave-falsa", { auth: { persistSession: false }, global: { fetch: fetchFalso } });
  return { sb, chamadas };
}

describe("paginar (leituras da mesa acima de 1000 linhas)", () => {
  it("sem paginar, .limit(5000) volta truncado em max-rows (o bug do H1)", async () => {
    const { sb } = clienteFalso(2500, 1000);
    const { data } = await sb.from("mesa_decisao").select("id, item_id").order("id").limit(5000);
    assert.equal(data?.length, 1000);
  });

  it("2500 linhas com max-rows 1000: lê todas, sem repetir nem pular", async () => {
    const { sb, chamadas } = clienteFalso(2500, 1000);
    const rows = await paginar<{ id: number }>(
      (de, ate) => sb.from("mesa_decisao").select("id, item_id").order("id", { ascending: true }).range(de, ate),
      "teste",
    );
    assert.equal(rows.length, 2500);
    assert.deepEqual(rows.map((r) => r.id), Array.from({ length: 2500 }, (_, i) => i + 1));
    assert.equal(chamadas.length, 4); // 1000 + 1000 + 500 + página vazia
    assert.equal(chamadas[1].searchParams.get("offset"), "1000");
  });

  it("max-rows MENOR que a página (500): página curta não encerra a leitura", async () => {
    const { sb } = clienteFalso(1700, 500);
    const rows = await paginar<{ id: number }>(
      (de, ate) => sb.from("mesa_rodada_item").select("id").order("id", { ascending: true }).range(de, ate),
      "teste",
    );
    assert.equal(rows.length, 1700);
    assert.equal(new Set(rows.map((r) => r.id)).size, 1700);
  });

  it("exatamente 1000 linhas e zero linhas", async () => {
    for (const n of [1000, 0]) {
      const { sb } = clienteFalso(n, 1000);
      const rows = await paginar((de, ate) => sb.from("t").select("id").order("id").range(de, ate), "teste");
      assert.equal(rows.length, n);
    }
  });

  it("erro do PostgREST vira exceção com contexto", async () => {
    await assert.rejects(
      paginar(async () => ({ data: null, error: { message: "boom" } }), "Falha ao carregar as decisões"),
      /Falha ao carregar as decisões: boom/,
    );
  });

  it("queries.ts: leituras que podem passar de 1000 linhas usam paginar e não .limit(5000)", () => {
    const src = readFileSync(join(process.cwd(), "src", "lib", "mesa", "queries.ts"), "utf8");
    assert.doesNotMatch(src, /\.limit\(5000\)/);
    for (const f of ["carregarItens", "carregarVigentes", "itensComPublicacaoAnterior", "rodadasComChassis", "carregarConferencia"]) {
      const corpo = src.slice(src.indexOf(`export async function ${f}(`));
      const fim = corpo.indexOf("\nexport ", 10);
      assert.match(fim > 0 ? corpo.slice(0, fim) : corpo, /paginar</, f);
    }
  });
});
