import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MSG_CHAT_INDISPONIVEL,
  MSG_CHAT_SEM_CONFIG,
  respostaTodosFalharam,
  responderComProviders,
} from "@/lib/chat/providers";

const CHAVES = ["DEEPSEEK_API_KEY", "GROQ_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "ANTHROPIC_API_KEY"];

test("sem provider configurado: 500 com texto genérico, sem nome de env", async (t) => {
  const salvo = Object.fromEntries(CHAVES.map((k) => [k, process.env[k]]));
  for (const k of CHAVES) delete process.env[k];
  t.after(() => {
    for (const k of CHAVES) if (salvo[k] !== undefined) process.env[k] = salvo[k];
  });
  t.mock.method(console, "error", () => {});

  const r = await responderComProviders({ messages: [{ role: "user", content: "oi" }] });
  assert.equal(r.status, 500);
  const corpo = await r.text();
  assert.deepEqual(JSON.parse(corpo), { error: MSG_CHAT_SEM_CONFIG });
  assert.doesNotMatch(corpo, /API_KEY|\.env/);
});

test("todos falharam: 503 genérico, sem err.message dos SDKs, mantém retryAfter", async (t) => {
  t.mock.method(console, "error", () => {});
  const segredo = "Incorrect API key provided: sk-ant-XXXX (org acme) — please retry in 12.3s";
  const r = respostaTodosFalharam(["deepseek", "groq"], new Error(segredo), [
    { provider: "deepseek", erro: "401 invalid key sk-XXXX" },
    { provider: "groq", erro: segredo },
  ]);
  assert.equal(r.status, 503);
  const corpo = await r.text();
  const j = JSON.parse(corpo) as Record<string, unknown>;
  assert.equal(j.error, MSG_CHAT_INDISPONIVEL);
  assert.equal(j.retryAfter, 13);
  assert.deepEqual(j.providers_tentados, ["deepseek", "groq"]);
  assert.equal("erros_detalhados" in j, false);
  assert.doesNotMatch(corpo, /sk-|API key|invalid key|acme/);
});

test("todos falharam sem dica de espera: retryAfter null", async (t) => {
  t.mock.method(console, "error", () => {});
  const j = JSON.parse(await respostaTodosFalharam(["gemini"], "boom", []).text()) as Record<string, unknown>;
  assert.equal(j.retryAfter, null);
  assert.equal(j.error, MSG_CHAT_INDISPONIVEL);
});
