/**
 * Regra do banner "sincronização NBS parada" (src/lib/sync/status-sync.ts).
 * Contexto: o sync ficou 7 dias parado (26/11 → 03/12/2026) sem ninguém ver.
 * Instantes absolutos (`...Z`) → asserções valem em qualquer fuso do processo.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  LIMITE_PARADO_MS,
  anuncioAlertaSync,
  avaliarSync,
  formatarDiaHora,
  formatarHaQuanto,
  mensagemAlertaSync,
  resumoAlertaSync,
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

describe("avaliarSync — limiar de 5h", () => {
  it("limite é 5h (2 rodadas de 2h + 1h de folga)", () => {
    assert.equal(LIMITE_PARADO_MS, 5 * 60 * 60 * 1000);
  });

  it("1 rodada perdida (sucesso há 4h30) ainda é ok", () => {
    const r = [reg("veiculos", "sucesso", antes(4.5 * H)), reg("vendas", "sucesso", antes(1 * H))];
    assert.equal(avaliarSync(r, AGORA).nivel, "ok");
  });

  it("ok quando veiculos e vendas tiveram sucesso há menos de 5h", () => {
    const r = [reg("veiculos", "sucesso", antes(1 * H)), reg("vendas", "sucesso", antes(2 * H))];
    assert.deepEqual(avaliarSync(r, AGORA), { nivel: "ok" });
  });

  it("exatamente 5h ainda é ok; 5h + 1ms vira parado", () => {
    const ok = [reg("veiculos", "sucesso", antes(LIMITE_PARADO_MS)), reg("vendas", "sucesso", antes(1 * H))];
    assert.equal(avaliarSync(ok, AGORA).nivel, "ok");
    const parado = [reg("veiculos", "sucesso", antes(LIMITE_PARADO_MS + 1)), reg("vendas", "sucesso", antes(1 * H))];
    const a = avaliarSync(parado, AGORA);
    assert.equal(a.nivel, "parado");
    assert.deepEqual(a.nivel === "parado" && a.fontes, ["veiculos"]);
  });

  it("basta UMA das fontes parada (vendas)", () => {
    const r = [reg("veiculos", "sucesso", antes(1 * H)), reg("vendas", "sucesso", antes(6 * H))];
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

describe("avaliarSync — amarelo (última rodada deu erro, ainda dentro de 5h)", () => {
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
    const r = [reg("veiculos", "sucesso", antes(6 * H)), reg("vendas", "sucesso", antes(1 * H)), reg("vendas", "erro", antes(10 * 60_000))];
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

});

describe("textos — nomeiam a fonte parada", () => {
  const desde = new Date("2026-11-26T17:00:00Z"); // 26/11 14h em Brasília; AGORA = 03/12 12h

  it("só vendas", () => {
    assert.equal(
      mensagemAlertaSync({ nivel: "parado", desde, fontes: ["vendas"] }, AGORA),
      "As vendas não são atualizadas a partir do sistema NBS desde 26/11 às 14h (há 6 dias). Avise o Marcos.",
    );
  });

  it("só estoque", () => {
    assert.equal(
      mensagemAlertaSync({ nivel: "parado", desde, fontes: ["veiculos"] }, AGORA),
      "O estoque não é atualizado a partir do sistema NBS desde 26/11 às 14h (há 6 dias). Avise o Marcos.",
    );
  });

  it("estoque e vendas (caso real), ordem fixa independente da entrada", () => {
    assert.equal(
      mensagemAlertaSync({ nivel: "parado", desde, fontes: ["vendas", "veiculos"] }, AGORA),
      "O estoque e as vendas não são atualizados a partir do sistema NBS desde 26/11 às 14h (há 6 dias). Avise o Marcos.",
    );
  });

  it("nunca teve sucesso", () => {
    assert.equal(
      mensagemAlertaSync({ nivel: "parado", desde: null, fontes: ["veiculos"] }, AGORA),
      "A atualização do estoque a partir do sistema NBS não concluiu nenhuma vez. Avise o Marcos.",
    );
  });

  it("amarelo nomeia a fonte", () => {
    assert.match(mensagemAlertaSync({ nivel: "falhou", fontes: ["vendas"] }, AGORA), /^A última atualização das vendas a partir do sistema NBS falhou\./);
  });

  it("resumo (minimizado) nomeia a fonte", () => {
    assert.equal(resumoAlertaSync({ nivel: "parado", desde, fontes: ["vendas"] }, AGORA), "As vendas sem atualização do NBS há 6 dias");
    assert.equal(resumoAlertaSync({ nivel: "parado", desde, fontes: ["veiculos", "vendas"] }, AGORA), "O estoque e as vendas sem atualização do NBS há 6 dias");
    assert.equal(resumoAlertaSync({ nivel: "parado", desde: null, fontes: ["veiculos"] }, AGORA), "O estoque sem atualização do NBS");
    assert.equal(resumoAlertaSync({ nivel: "falhou", fontes: ["veiculos"] }, AGORA), "Última atualização do estoque com o NBS falhou");
  });

  it("anúncio pro leitor de tela não depende do tempo relativo", () => {
    const a = { nivel: "parado" as const, desde, fontes: ["vendas"] };
    assert.equal(anuncioAlertaSync(a), "Atenção: as vendas sem atualização do sistema NBS desde 26/11 às 14h. Avise o Marcos.");
    assert.doesNotMatch(anuncioAlertaSync(a), /há /);
  });

  it("ok → textos vazios", () => {
    assert.equal(mensagemAlertaSync({ nivel: "ok" }, AGORA), "");
    assert.equal(resumoAlertaSync({ nivel: "ok" }, AGORA), "");
    assert.equal(anuncioAlertaSync({ nivel: "ok" }), "");
  });
});
