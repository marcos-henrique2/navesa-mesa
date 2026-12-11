import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { SupabaseClient } from "@supabase/supabase-js";
import { devePurgar, diaBrasilia, purgarLixeiraUmaVezPorDia, registrarDiffEstoque } from "../scripts/sync-nbs/relatorios-diff";

function sbFalso(resposta: { data?: unknown; error?: { message: string; code?: string } | null }, chamadas: string[] = []) {
  return {
    rpc: async (nome: string) => {
      chamadas.push(nome);
      return { data: resposta.data ?? null, error: resposta.error ?? null };
    },
  } as unknown as SupabaseClient;
}

describe("sync: ganchos da 060 (nunca derrubam o sync)", () => {
  it("diff ok resume os eventos", async () => {
    const r = await registrarDiffEstoque(sbFalso({ data: { entraram: 2, sairam: 1, mudaram_patio: 1, mudaram_loja: 0, campos: 5 } }), "nbs");
    assert.equal(r.ok, true);
    assert.match(r.mensagem, /2 entraram, 1 saíram, 1 mudaram de pátio\/loja, 5 campo/);
  });

  it("060 não aplicada = aviso, sem exceção", async () => {
    const r = await registrarDiffEstoque(sbFalso({ error: { message: "Could not find the function", code: "PGRST202" } }), "fipe");
    assert.equal(r.ok, false);
    assert.match(r.mensagem, /060 ainda não aplicada/);
  });

  it("exceção do cliente vira aviso", async () => {
    const sb = { rpc: async () => { throw new Error("rede"); } } as unknown as SupabaseClient;
    const r = await registrarDiffEstoque(sb, "nbs");
    assert.equal(r.ok, false);
  });

  it("purga 1x por dia (marcador local)", async () => {
    assert.equal(devePurgar(null, "2026-12-11"), true);
    assert.equal(devePurgar("2026-12-11", "2026-12-11"), false);
    const dir = mkdtempSync(join(tmpdir(), "purga-"));
    const arq = join(dir, "m.json");
    const chamadas: string[] = [];
    const agora = new Date("2026-12-11T15:00:00Z");
    const r1 = await purgarLixeiraUmaVezPorDia(sbFalso({ data: 3 }, chamadas), arq, agora);
    assert.match(r1!.mensagem, /3 relatório/);
    assert.deepEqual(JSON.parse(readFileSync(arq, "utf8")), { dia: diaBrasilia(agora) });
    assert.equal(await purgarLixeiraUmaVezPorDia(sbFalso({ data: 0 }, chamadas), arq, agora), null);
    assert.deepEqual(chamadas, ["relatorio_purgar_lixeira"]);
  });
});
