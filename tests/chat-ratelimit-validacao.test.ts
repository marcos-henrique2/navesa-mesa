/**
 * M5 — rate limit do /api/chat nunca libera sem limite (sem Upstash ou com erro nele).
 * B1 — corpo do POST /api/chat validado com zod (nº de mensagens, tamanho de cada e total).
 */
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  JANELA_MEMORIA_MS,
  LIMITE_MEMORIA,
  _zerarLimiteEmMemoria,
  aplicarRateLimit,
  limitarEmMemoria,
} from "@/lib/ratelimit";
import {
  MAX_BYTES_CORPO,
  MAX_CHARS_MENSAGEM,
  MAX_CHARS_TOTAL_MENSAGENS,
  MAX_MENSAGENS_CHAT,
  recortarHistorico,
  validarCorpoChat,
} from "@/lib/chat/validar-corpo";
import type { ChatMessage } from "@/lib/chat/providers";

describe("rate limit em memória (fallback)", () => {
  beforeEach(() => _zerarLimiteEmMemoria());

  it(`libera ${LIMITE_MEMORIA} por minuto e bloqueia a seguinte`, () => {
    const t0 = 1_000_000;
    for (let i = 0; i < LIMITE_MEMORIA; i++) assert.equal(limitarEmMemoria("u1", t0 + i).success, true);
    const r = limitarEmMemoria("u1", t0 + LIMITE_MEMORIA);
    assert.equal(r.success, false);
    assert.equal(r.remaining, 0);
    assert.equal(r.reset, t0 + JANELA_MEMORIA_MS);
  });

  it("conta separado por usuário", () => {
    for (let i = 0; i < LIMITE_MEMORIA; i++) limitarEmMemoria("u1", 1);
    assert.equal(limitarEmMemoria("u1", 2).success, false);
    assert.equal(limitarEmMemoria("u2", 2).success, true);
  });

  it("janela desliza: depois de 1 minuto libera de novo", () => {
    for (let i = 0; i < LIMITE_MEMORIA; i++) limitarEmMemoria("u1", 0);
    assert.equal(limitarEmMemoria("u1", JANELA_MEMORIA_MS - 1).success, false);
    assert.equal(limitarEmMemoria("u1", JANELA_MEMORIA_MS + 1).success, true);
  });

  it("sem Upstash (limiter null) usa o contador em memória", async () => {
    for (let i = 0; i < LIMITE_MEMORIA; i++) assert.equal((await aplicarRateLimit("u3", null)).success, true);
    assert.equal((await aplicarRateLimit("u3", null)).success, false);
  });

  it("Upstash com erro NÃO libera: cai no contador em memória", async () => {
    const quebrado = { limit: async () => Promise.reject(new Error("rede")) };
    const erroOriginal = console.error;
    console.error = () => {};
    try {
      for (let i = 0; i < LIMITE_MEMORIA; i++) assert.equal((await aplicarRateLimit("u4", quebrado)).success, true);
      assert.equal((await aplicarRateLimit("u4", quebrado)).success, false);
    } finally {
      console.error = erroOriginal;
    }
  });

  it("Upstash ok: usa a resposta dele", async () => {
    const upstash = { limit: async () => ({ success: false, limit: 10, remaining: 0, reset: 123, pending: Promise.resolve() }) };
    assert.deepEqual(await aplicarRateLimit("u5", upstash), { success: false, limit: 10, remaining: 0, reset: 123 });
  });
});

const corpo = (o: unknown) => JSON.stringify(o);
const msg = (role: "user" | "assistant", content: string): ChatMessage => ({ role, content });

describe("validarCorpoChat", () => {
  it("aceita corpo válido (sem bundle, modo cérebro)", () => {
    const r = validarCorpoChat(corpo({ messages: [msg("user", "oi")], periodo: { inicio: "01/11/2026", fim: null } }));
    assert.equal(r.ok, true);
  });

  it("aceita bundle com sumario e descarta campos extras das mensagens", () => {
    const bundle = {
      sumario: { qt: 1, faturamento: 2, margem: 3, margemPct: 4, ganhosIndiretos: 5, margemSemBonus: 6, dependeDeBonus: false },
      lojas: [],
    };
    const r = validarCorpoChat(corpo({ messages: [{ role: "user", content: "oi", id: 9 }], bundle, modelo: "rapido" }));
    assert.ok(r.ok);
    assert.deepEqual(r.body.messages, [{ role: "user", content: "oi" }]);
    assert.equal(r.body.bundle?.sumario.qt, 1);
  });

  const invalidos: [string, string][] = [
    ["JSON quebrado", "{"],
    ["sem messages", corpo({})],
    ["messages vazio", corpo({ messages: [] })],
    ["role inválido", corpo({ messages: [{ role: "system", content: "x" }] })],
    ["content não-string", corpo({ messages: [{ role: "user", content: 1 }] })],
    ["última mensagem do assistente", corpo({ messages: [msg("user", "a"), msg("assistant", "b")] })],
    ["mensagens demais", corpo({ messages: Array.from({ length: MAX_MENSAGENS_CHAT + 1 }, () => msg("user", "a")) })],
    ["mensagem longa demais", corpo({ messages: [msg("user", "a".repeat(MAX_CHARS_MENSAGEM + 1))] })],
    [
      "total longo demais",
      corpo({
        messages: Array.from({ length: Math.ceil(MAX_CHARS_TOTAL_MENSAGENS / MAX_CHARS_MENSAGEM) + 1 }, () =>
          msg("user", "a".repeat(MAX_CHARS_MENSAGEM)),
        ),
      }),
    ],
    ["bundle sem sumario", corpo({ messages: [msg("user", "a")], bundle: { lojas: [] } })],
    ["modelo desconhecido", corpo({ messages: [msg("user", "a")], modelo: "opus" })],
    ["corpo acima do teto de bytes", corpo({ messages: [msg("user", "a")], lixo: "x".repeat(MAX_BYTES_CORPO) })],
  ];
  for (const [nome, texto] of invalidos) {
    it(`rejeita: ${nome}`, () => {
      const r = validarCorpoChat(texto);
      assert.equal(r.ok, false);
    });
  }
});

describe("recortarHistorico", () => {
  it(`manda no máximo ${MAX_MENSAGENS_CHAT} mensagens e começa pelo usuário`, () => {
    const hist = Array.from({ length: 121 }, (_, i) => msg(i % 2 === 0 ? "user" : "assistant", `m${i}`));
    const r = recortarHistorico(hist);
    assert.ok(r.length <= MAX_MENSAGENS_CHAT);
    assert.equal(r[0].role, "user");
    assert.equal(r[r.length - 1].content, "m120");
    assert.equal(validarCorpoChat(corpo({ messages: r })).ok, true);
  });

  it("corta as mais antigas quando o total de caracteres estoura", () => {
    const grande = "a".repeat(MAX_CHARS_MENSAGEM - 10);
    const hist = Array.from({ length: 10 }, (_, i) => msg(i % 2 === 0 ? "user" : "assistant", grande)).concat(msg("user", "fim"));
    const r = recortarHistorico(hist);
    assert.ok(r.reduce((t, m) => t + m.content.length, 0) <= MAX_CHARS_TOTAL_MENSAGENS);
    assert.equal(r[r.length - 1].content, "fim");
    assert.equal(validarCorpoChat(corpo({ messages: r })).ok, true);
  });
});
