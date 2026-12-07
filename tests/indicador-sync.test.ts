import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatarHaCurto, indicadorSync, type IndicadorSync, type RegistroSync } from "@/lib/sync/status-sync";

const texto = (i: IndicadorSync) => (i.estado === "desconhecido" ? null : i.texto);

const AGORA = new Date("2026-12-07T15:00:00Z");
const reg = (fonte: string, status: string, fim: string): RegistroSync => ({
  fonte,
  status,
  iniciado_em: fim,
  finalizado_em: fim,
});

describe("indicadorSync (rodapé do menu)", () => {
  it("sem registro do estoque → desconhecido", () => {
    assert.deepEqual(indicadorSync([], AGORA), { estado: "desconhecido" });
    assert.deepEqual(indicadorSync([reg("vendas", "sucesso", "2026-12-07T14:50:00Z")], AGORA), { estado: "desconhecido" });
  });

  it("último sucesso recente → ok com minutos", () => {
    const r = indicadorSync([reg("veiculos", "sucesso", "2026-12-07T14:48:00Z")], AGORA);
    assert.equal(r.estado, "ok");
    assert.equal(texto(r), "NBS atualizado há 12 min");
  });

  it("erro mais recente não apaga o último sucesso", () => {
    const r = indicadorSync(
      [reg("veiculos", "sucesso", "2026-12-07T13:30:00Z"), reg("veiculos", "erro", "2026-12-07T14:55:00Z")],
      AGORA,
    );
    assert.equal(r.estado, "ok");
    assert.equal(texto(r), "NBS atualizado há 1h");
  });

  it("exatamente 3h ainda é ok; acima de 3h vira atrasado", () => {
    assert.equal(indicadorSync([reg("veiculos", "sucesso", "2026-12-07T12:00:00Z")], AGORA).estado, "ok");
    const r = indicadorSync([reg("veiculos", "sucesso", "2026-12-07T11:00:00Z")], AGORA);
    assert.equal(r.estado, "atrasado");
    assert.equal(texto(r), "Sync atrasado há 4h");
  });
});

describe("formatarHaCurto", () => {
  it("min / h / dias", () => {
    assert.equal(formatarHaCurto(new Date("2026-12-07T14:59:30Z"), AGORA), "há 0 min");
    assert.equal(formatarHaCurto(new Date("2026-12-07T13:01:00Z"), AGORA), "há 1h");
    assert.equal(formatarHaCurto(new Date("2026-12-05T14:00:00Z"), AGORA), "há 2 dias");
    // relógio adiantado não gera negativo
    assert.equal(formatarHaCurto(new Date("2026-12-07T15:05:00Z"), AGORA), "há 0 min");
  });
});
