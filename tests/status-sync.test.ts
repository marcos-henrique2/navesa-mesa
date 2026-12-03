/**
 * Regra do banner "sincronização NBS parada" (src/lib/sync/status-sync.ts).
 * Contexto: o sync ficou 7 dias parado (26/11 → 03/12/2026) sem ninguém ver.
 * Instantes absolutos (`...Z`) → asserções valem em qualquer fuso do processo.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  LIMITE_PARADO_MS,
  avaliarSync,
  formatarDiaHora,
  formatarHaQuanto,
  mensagemAlertaSync,
  ultimaExecucao,
  ultimoSucesso,
  type RegistroSync,
} from "@/lib/sync/status-sync";

const AGORA = new Date("2026-12-03T15:00:00Z"); // 03/12 12h em Brasília

const reg = (fonte: string, status: string, fimIso: string | null, inicioIso?: string): RegistroSync => ({
  fonte,
  status,
  iniciado_em: inicioIso ?? new Date(new Date(fimIso ?? AGORA).getTime() - 60_000).toISOString(),
  finalizado_em: fimIso,
});

const antes = (msAtras: number): string => new Date(AGORA.getTime() - msAtras).toISOString();
const H = 60 * 60 * 1000;

describe("avaliarSync — limiar de 4h", () => {
  it("ok quando veiculos e vendas tiveram sucesso há menos de 4h", () => {
    const r = [reg("veiculos", "sucesso", antes(1 * H)), reg("vendas", "sucesso", antes(2 * H))];
    assert.deepEqual(avaliarSync(r, AGORA), { nivel: "ok" });
  });

  it("exatamente 4h ainda é ok; 4h + 1ms vira parado", () => {
    const ok = [reg("veiculos", "sucesso", antes(LIMITE_PARADO_MS)), reg("vendas", "sucesso", antes(1 * H))];
    assert.equal(avaliarSync(ok, AGORA).nivel, "ok");
    const parado = [reg("veiculos", "sucesso", antes(LIMITE_PARADO_MS + 1)), reg("vendas", "sucesso", antes(1 * H))];
    const a = avaliarSync(parado, AGORA);
    assert.equal(a.nivel, "parado");
    assert.deepEqual(a.nivel === "parado" && a.fontes, ["veiculos"]);
  });

  it("basta UMA das fontes parada (vendas)", () => {
    const r = [reg("veiculos", "sucesso", antes(1 * H)), reg("vendas", "sucesso", antes(5 * H))];
    const a = avaliarSync(r, AGORA);
    assert.equal(a.nivel, "parado");
    assert.deepEqual(a.nivel === "parado" && a.fontes, ["vendas"]);
  });

  it("desde = o último sucesso MAIS ANTIGO entre as fontes paradas", () => {
    const r = [reg("veiculos", "sucesso", antes(7 * 24 * H)), reg("vendas", "sucesso", antes(6 * 24 * H))];
    const a = avaliarSync(r, AGORA);
    assert.equal(a.nivel === "parado" && a.desde?.toISOString(), antes(7 * 24 * H));
  });

  it("usa o sucesso MAIS RECENTE da fonte, mesmo com erros depois", () => {
    const r = [
      reg("veiculos", "sucesso", antes(10 * H)),
      reg("veiculos", "sucesso", antes(1 * H)),
      reg("vendas", "sucesso", antes(1 * H)),
    ];
    assert.equal(avaliarSync(r, AGORA).nivel, "ok");
  });

  it("finalizado_em nulo cai pro iniciado_em", () => {
    const r = [reg("veiculos", "sucesso", null, antes(1 * H)), reg("vendas", "sucesso", antes(1 * H))];
    assert.equal(avaliarSync(r, AGORA).nivel, "ok");
  });
});

describe("avaliarSync — fontes ignoradas", () => {
  it("fipe/custos/markup_piloto/retencao em erro ou antigos não disparam alerta", () => {
    const r = [
      reg("veiculos", "sucesso", antes(1 * H)),
      reg("vendas", "sucesso", antes(1 * H)),
      reg("fipe", "erro", antes(10 * 24 * H)),
      reg("custos", "sucesso", antes(10 * 24 * H)),
      reg("markup_piloto", "erro", antes(30 * H)),
      reg("retencao", "erro", antes(1 * H)),
    ];
    assert.deepEqual(avaliarSync(r, AGORA), { nivel: "ok" });
  });

  it("sucesso recente de fonte ignorada não salva fonte principal parada", () => {
    const r = [reg("veiculos", "sucesso", antes(8 * H)), reg("fipe", "sucesso", antes(1 * H)), reg("vendas", "sucesso", antes(1 * H))];
    assert.equal(avaliarSync(r, AGORA).nivel, "parado");
  });
});

describe("avaliarSync — sem registros / nunca teve sucesso", () => {
  it("lista vazia → ok (não alerta: pode ser RLS sem sessão)", () => {
    assert.deepEqual(avaliarSync([], AGORA), { nivel: "ok" });
  });

  it("só fontes ignoradas → ok", () => {
    assert.deepEqual(avaliarSync([reg("fipe", "erro", antes(1 * H))], AGORA), { nivel: "ok" });
  });

  it("fonte rodou mas nunca teve sucesso → parado com desde=null", () => {
    const r = [reg("veiculos", "erro", antes(1 * H)), reg("vendas", "sucesso", antes(1 * H))];
    assert.deepEqual(avaliarSync(r, AGORA), { nivel: "parado", desde: null, fontes: ["veiculos"] });
  });
});

describe("avaliarSync — amarelo (última rodada deu erro, ainda dentro de 4h)", () => {
  it("última execução de vendas = erro, sucesso há 2h → falhou", () => {
    const r = [
      reg("veiculos", "sucesso", antes(1 * H)),
      reg("vendas", "sucesso", antes(2 * H)),
      reg("vendas", "erro", antes(10 * 60_000)),
    ];
    assert.deepEqual(avaliarSync(r, AGORA), { nivel: "falhou", fontes: ["vendas"] });
  });

  it("em_andamento depois do sucesso não é falha", () => {
    const r = [reg("veiculos", "sucesso", antes(1 * H)), reg("vendas", "sucesso", antes(2 * H)), reg("vendas", "em_andamento", null, antes(5 * 60_000))];
    assert.equal(avaliarSync(r, AGORA).nivel, "ok");
  });

  it("parado tem prioridade sobre falhou", () => {
    const r = [reg("veiculos", "sucesso", antes(5 * H)), reg("vendas", "sucesso", antes(1 * H)), reg("vendas", "erro", antes(10 * 60_000))];
    assert.equal(avaliarSync(r, AGORA).nivel, "parado");
  });
});

describe("helpers", () => {
  it("ultimoSucesso / ultimaExecucao por fonte", () => {
    const r = [reg("vendas", "sucesso", antes(3 * H)), reg("vendas", "erro", antes(1 * H)), reg("veiculos", "sucesso", antes(0))];
    assert.equal(ultimoSucesso(r, "vendas")?.toISOString(), antes(3 * H));
    assert.equal(ultimaExecucao(r, "vendas")?.status, "erro");
    assert.equal(ultimoSucesso(r, "fipe"), null);
  });
});

describe("formatação — fuso America/Sao_Paulo", () => {
  it("26/11 17:00Z = 26/11 às 14h em Brasília", () => {
    assert.equal(formatarDiaHora(new Date("2026-11-26T17:00:00Z")), "26/11 às 14h");
  });

  it("minutos aparecem quando não são zero", () => {
    assert.equal(formatarDiaHora(new Date("2026-11-26T17:05:00Z")), "26/11 às 14h05");
  });

  it("01:30Z ainda é o dia anterior em Brasília (22h30)", () => {
    assert.equal(formatarDiaHora(new Date("2026-11-27T01:30:00Z")), "26/11 às 22h30");
  });

  it("meia-noite em Brasília = 00h", () => {
    assert.equal(formatarDiaHora(new Date("2026-11-27T03:00:00Z")), "27/11 às 00h");
  });

  it("tempo relativo: minutos, horas, dias", () => {
    assert.equal(formatarHaQuanto(new Date(antes(1 * 60_000)), AGORA), "há 1 minuto");
    assert.equal(formatarHaQuanto(new Date(antes(30 * 60_000)), AGORA), "há 30 minutos");
    assert.equal(formatarHaQuanto(new Date(antes(1 * H)), AGORA), "há 1 hora");
    assert.equal(formatarHaQuanto(new Date(antes(47 * H)), AGORA), "há 47 horas");
    assert.equal(formatarHaQuanto(new Date(antes(7 * 24 * H)), AGORA), "há 7 dias");
  });

  it("mensagem completa do caso real (parado desde 26/11 14h, agora 03/12 12h)", () => {
    const desde = new Date("2026-11-26T17:00:00Z");
    const msg = mensagemAlertaSync({ nivel: "parado", desde, fontes: ["veiculos", "vendas"] }, AGORA);
    assert.equal(
      msg,
      "Os dados não são atualizados desde 26/11 às 14h (há 6 dias). A sincronização com o NBS está parada — avise o responsável.",
    );
  });

  it("ok → mensagem vazia", () => {
    assert.equal(mensagemAlertaSync({ nivel: "ok" }, AGORA), "");
  });
});
