import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { deveRodarPoda, podarSnapshotsVeiculos, PODA_LOTE_PADRAO } from "../scripts/sync-nbs/podar-snapshots";

type Rpc = Pick<SupabaseClient, "rpc">;

function sbFalso(resposta: () => Promise<{ data: unknown; error: { message: string } | null }>) {
  const chamadas: { fn: string; args: unknown }[] = [];
  const sb = {
    rpc(fn: string, args: unknown) {
      chamadas.push({ fn, args });
      return resposta();
    },
  } as unknown as Rpc;
  return { sb, chamadas };
}

describe("podarSnapshotsVeiculos (retenção 055)", () => {
  it("chama a RPC com o lote padrão e mapeia a linha (bigint como string)", async () => {
    const { sb, chamadas } = sbFalso(async () => ({
      data: [{ linhas_apagadas: "1130", snapshots_tocados: 1, cabecalhos_apagados: 0, pode_haver_mais: false, linhas_podaveis: null }],
      error: null,
    }));
    const r = await podarSnapshotsVeiculos(sb);
    assert.deepEqual(chamadas, [{ fn: "podar_snapshots_veiculos", args: { p_max_linhas: PODA_LOTE_PADRAO } }]);
    assert.deepEqual(r, { ok: true, linhasApagadas: 1130, snapshotsTocados: 1, cabecalhosApagados: 0, podeHaverMais: false });
  });

  it("repassa o lote informado e sinaliza backlog", async () => {
    const { sb, chamadas } = sbFalso(async () => ({
      data: [{ linhas_apagadas: 200, snapshots_tocados: 3, cabecalhos_apagados: 1, pode_haver_mais: true }],
      error: null,
    }));
    const r = await podarSnapshotsVeiculos(sb, 200);
    assert.equal((chamadas[0].args as { p_max_linhas: number }).p_max_linhas, 200);
    assert.ok(r.ok && r.podeHaverMais && r.linhasApagadas === 200 && r.cabecalhosApagados === 1);
  });

  it("erro do PostgREST vira { ok: false } — não lança", async () => {
    const { sb } = sbFalso(async () => ({ data: null, error: { message: "canceling statement due to statement timeout" } }));
    const r = await podarSnapshotsVeiculos(sb);
    assert.deepEqual(r, { ok: false, erro: "canceling statement due to statement timeout" });
  });

  it("função inexistente (migration 055 não aplicada) não derruba o sync", async () => {
    const { sb } = sbFalso(async () => ({
      data: null,
      error: { message: "Could not find the function public.podar_snapshots_veiculos(p_max_linhas) in the schema cache" },
    }));
    const r = await podarSnapshotsVeiculos(sb);
    assert.equal(r.ok, false);
  });

  it("exceção de rede (rejeição) vira { ok: false } — não lança", async () => {
    const { sb } = sbFalso(async () => {
      throw new Error("fetch failed");
    });
    const r = await podarSnapshotsVeiculos(sb);
    assert.deepEqual(r, { ok: false, erro: "fetch failed" });
  });

  it("resposta vazia é tratada como erro", async () => {
    const { sb } = sbFalso(async () => ({ data: [], error: null }));
    const r = await podarSnapshotsVeiculos(sb);
    assert.equal(r.ok, false);
  });
});

describe("deveRodarPoda (gancho no fim do sync)", () => {
  const base = { supabaseDisponivel: true, snapshotIdAtual: 700, argv: ["node", "index.ts"] };

  it("roda quando há service_role e a rodada gravou snapshot", () => {
    assert.equal(deveRodarPoda(base), true);
  });

  it("não roda sem credencial Supabase", () => {
    assert.equal(deveRodarPoda({ ...base, supabaseDisponivel: false }), false);
  });

  it("não roda se a rodada não gravou snapshot (null/undefined)", () => {
    assert.equal(deveRodarPoda({ ...base, snapshotIdAtual: null }), false);
    assert.equal(deveRodarPoda({ ...base, snapshotIdAtual: undefined }), false);
  });

  it("snapshot id 0 conta como gravado (só null/undefined bloqueia)", () => {
    assert.equal(deveRodarPoda({ ...base, snapshotIdAtual: 0 }), true);
  });

  it("--sem-poda-snapshots desliga", () => {
    assert.equal(deveRodarPoda({ ...base, argv: [...base.argv, "--sem-poda-snapshots"] }), false);
  });
});
