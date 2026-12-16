/**
 * selectAll paralelo (perf/carga-dados-auth): conta na 1ª página e busca o resto
 * em paralelo. Tem que devolver EXATAMENTE as mesmas linhas, na mesma ordem, que o
 * laço sequencial antigo — vendas/custos/veículos alimentam números exibidos.
 *
 * supabase-js REAL com fetch falso que imita o PostgREST (offset/limit/max-rows e
 * Content-Range quando o Prefer pede count=exact).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { selectAll, mapComLimite } from "@/lib/data/supabase";

type Linha = { id: number; valor: number };

function clienteFalso(opts: {
  total: number;
  maxRows?: number;
  atrasoMs?: number;
  crescerApos?: number;
  falharOffset?: number;
  /** Resposta sem Content-Range (count nulo), mesmo pedindo count=exact. */
  semContagem?: boolean;
  /** Apaga N linhas do fim logo depois da contagem. */
  encolherApos?: number;
  /** Insere N linhas no INÍCIO da ordenação logo depois da contagem (desloca os offsets). */
  inserirNoInicioApos?: number;
}) {
  const linhas: Linha[] = Array.from({ length: opts.total }, (_, i) => ({ id: i + 1, valor: Math.round((i * 1234.56) % 99999) / 100 }));
  const chamadas: URL[] = [];
  let emVoo = 0;
  let picoEmVoo = 0;
  const fetchFalso: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    chamadas.push(url);
    emVoo++;
    picoEmVoo = Math.max(picoEmVoo, emVoo);
    try {
      if (opts.atrasoMs) await new Promise((r) => setTimeout(r, opts.atrasoMs! * (1 + (chamadas.length % 3))));
      const offset = Number(url.searchParams.get("offset") ?? 0);
      if (opts.falharOffset !== undefined && offset === opts.falharOffset) {
        return new Response(JSON.stringify({ message: "boom" }), { status: 500, headers: { "Content-Type": "application/json" } });
      }
      const limit = Number(url.searchParams.get("limit") ?? Infinity);
      const pagina = linhas.slice(offset, offset + Math.min(limit, opts.maxRows ?? 1000));
      const headers = new Headers({ "Content-Type": "application/json" });
      const prefer = new Headers(init?.headers).get("Prefer") ?? "";
      if (prefer.includes("count=exact")) {
        if (!opts.semContagem) headers.set("Content-Range", `${offset}-${offset + pagina.length - 1}/${linhas.length}`);
        // Simula o sync gravando linhas novas logo depois da contagem.
        if (opts.crescerApos) for (let i = 0; i < opts.crescerApos; i++) linhas.push({ id: linhas.length + 1, valor: 1 });
        if (opts.encolherApos) linhas.splice(linhas.length - opts.encolherApos, opts.encolherApos);
        if (opts.inserirNoInicioApos) for (let i = 0; i < opts.inserirNoInicioApos; i++) linhas.unshift({ id: -(i + 1), valor: 2 });
      }
      return new Response(JSON.stringify(pagina), { status: 200, headers });
    } finally {
      emVoo--;
    }
  };
  const sb = createClient("http://localhost:54321", "chave-falsa", { auth: { persistSession: false }, global: { fetch: fetchFalso } });
  return { sb, chamadas, pico: () => picoEmVoo };
}

/** Cópia fiel do laço sequencial ANTERIOR (referência). */
async function selectAllSequencialAntigo<T>(sb: SupabaseClient, tabela: string, orderBy: string, pageSize = 1000): Promise<T[]> {
  const all: T[] = [];
  let from = 0;
  while (true) {
    const { data, error } = await sb.from(tabela).select("*").order(orderBy, { ascending: true }).range(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;
    all.push(...(data as T[]));
    if (data.length < pageSize) break;
    from += pageSize;
  }
  return all;
}

describe("selectAll paralelo", () => {
  for (const total of [0, 1, 999, 1000, 1001, 2000, 4321, 10000]) {
    it(`${total} linhas: mesmas linhas e mesma ordem do laço sequencial`, async () => {
      const novo = clienteFalso({ total, atrasoMs: 2 });
      const antigo = clienteFalso({ total });
      const a = await selectAll<Linha>(novo.sb, "vendas", { orderBy: "id" });
      const b = await selectAllSequencialAntigo<Linha>(antigo.sb, "vendas", "id");
      assert.deepEqual(a, b);
      assert.equal(a.length, total);
    });
  }

  it("9.500 linhas: 10 requisições e no máx. 4 em voo", async () => {
    const { sb, chamadas, pico } = clienteFalso({ total: 9500, atrasoMs: 5 });
    await selectAll<Linha>(sb, "vendas", { orderBy: "id" });
    assert.equal(chamadas.length, 10);
    assert.ok(pico() <= 4, `pico em voo ${pico()}`);
    assert.ok(pico() > 1, "deveria paralelizar");
  });

  it("tabela cresce depois da contagem: a cauda é lida sequencialmente, nada se perde", async () => {
    const { sb } = clienteFalso({ total: 3000, crescerApos: 1500 });
    const rows = await selectAll<Linha>(sb, "vendas", { orderBy: "id" });
    assert.equal(rows.length, 4500);
    assert.deepEqual(rows.map((r) => r.id), Array.from({ length: 4500 }, (_, i) => i + 1));
  });

  it("desempate vira 2ª coluna do ORDER BY", async () => {
    const { sb, chamadas } = clienteFalso({ total: 10 });
    await selectAll<Linha>(sb, "vendas", { orderBy: "data_venda", desempate: "id" });
    assert.equal(chamadas[0].searchParams.get("order"), "data_venda.asc,id.asc");
  });

  it("sem contagem (count nulo): cai no critério antigo e lê tudo sequencialmente", async () => {
    for (const total of [0, 999, 1000, 2500]) {
      const { sb, chamadas } = clienteFalso({ total, semContagem: true });
      const rows = await selectAll<Linha>(sb, "vendas", { orderBy: "id" });
      assert.deepEqual(rows.map((r) => r.id), Array.from({ length: total }, (_, i) => i + 1), `total ${total}`);
      assert.equal(chamadas.length, Math.floor(total / 1000) + 1, `total ${total}`);
    }
  });

  it("max-rows do servidor menor que a página: continua do offset real até o total", async () => {
    const { sb } = clienteFalso({ total: 4321, maxRows: 500, atrasoMs: 1 });
    const rows = await selectAll<Linha>(sb, "vendas", { orderBy: "id" });
    assert.deepEqual(rows.map((r) => r.id), Array.from({ length: 4321 }, (_, i) => i + 1));
  });

  it("linhas apagadas depois da contagem: lança erro claro (não devolve carga truncada)", async () => {
    const { sb } = clienteFalso({ total: 3500, encolherApos: 200 });
    await assert.rejects(
      selectAll<Linha>(sb, "vendas", { orderBy: "id" }),
      /Carga incompleta de vendas: 3300 de 3500 linhas lidas/,
    );
  });

  it("linha repetida entre páginas (offsets deslocados): deduplica pela chave e avisa", async (t) => {
    const aviso = t.mock.method(console, "warn", () => {});
    const { sb } = clienteFalso({ total: 3000, inserirNoInicioApos: 1 });
    // A linha nova entra antes do que já foi lido (fica de fora): a id 1000 volta na página seguinte e é descartada.
    const rows = await selectAll<Linha>(sb, "vendas", { orderBy: "id" });
    const ids = rows.map((r) => r.id);
    assert.equal(new Set(ids).size, ids.length, "sem ids repetidos");
    assert.deepEqual(ids, Array.from({ length: 3000 }, (_, i) => i + 1));
    assert.equal(aviso.mock.callCount(), 1);
    assert.match(String(aviso.mock.calls[0].arguments[0]), /vendas: 1 linha\(s\) repetida\(s\) por "id"/);
  });

  it("chave de dedup: padrão é o desempate; pode ser passada explicitamente", async (t) => {
    t.mock.method(console, "warn", () => {});
    const { sb } = clienteFalso({ total: 1500, inserirNoInicioApos: 1 });
    const rows = await selectAll<Linha>(sb, "vendas", { orderBy: "valor", desempate: "id" });
    assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
  });

  it("erro em qualquer página propaga (não devolve lista parcial)", async () => {
    const { sb } = clienteFalso({ total: 5000, falharOffset: 3000 });
    await assert.rejects(selectAll<Linha>(sb, "vendas", { orderBy: "id" }), /Falha ao ler vendas: boom/);
  });
});

describe("mapComLimite", () => {
  it("mantém a ordem dos itens mesmo terminando fora de ordem", async () => {
    const out = await mapComLimite([30, 5, 20, 1, 10], 3, async (ms) => {
      await new Promise((r) => setTimeout(r, ms));
      return ms;
    });
    assert.deepEqual(out, [30, 5, 20, 1, 10]);
  });

  it("lista vazia não chama fn", async () => {
    let n = 0;
    assert.deepEqual(await mapComLimite([], 4, async () => ++n), []);
    assert.equal(n, 0);
  });
});
