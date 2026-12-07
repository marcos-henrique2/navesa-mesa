/**
 * Portabilidade para o serviço Windows (fatia 1a): CLI pinado, env do processo filho,
 * modos Rápido/Avançado e config por env.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolverCliClaude } from "@cerebro/cli-claude";
import { ENV_REPASSADAS, envDoCli, opcoesAgente } from "@cerebro/agente";
import { carregarConfig, uiHabilitada } from "@cerebro/config";
import { criarServidorMcp } from "@cerebro/mcp/sdk-server";
import { logMudo } from "@cerebro/log";

const W = (s: string) => s.replace(/\//g, "\\"); // caminho Windows sem brigar com escape

test("cli: CEREBRO_CLAUDE_BIN tem prioridade; Windows usa o claude.exe do pacote do SDK; Linux deixa o SDK escolher", () => {
  const pedidos: string[] = [];
  const resolver = (s: string) => { pedidos.push(s); return W(`C:/app/node_modules/${s}`); };
  assert.equal(resolverCliClaude({ CEREBRO_CLAUDE_BIN: W("D:/claude.exe") }, "win32", "x64", resolver), W("D:/claude.exe"));
  assert.equal(resolverCliClaude({}, "win32", "x64", resolver), W("C:/app/node_modules/@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe"));
  assert.deepEqual(pedidos, ["@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe"]);
  assert.equal(resolverCliClaude({}, "linux", "x64", resolver), undefined);
  assert.equal(resolverCliClaude({}, "win32", "arm64", () => { throw new Error("não instalado"); }), undefined);
});

test("cli: neste Windows o binário resolvido existe (pacote opcional do SDK, versão do package-lock)", { skip: process.platform !== "win32" }, () => {
  const bin = resolverCliClaude({});
  assert.ok(bin && existsSync(bin), `não achei ${bin}`);
  assert.match(bin, /claude-agent-sdk-win32-x64[\\/]claude\.exe$/);
});

test("envDoCli: repassa as variáveis do Windows, nunca segredos do cérebro, e não duplica PATH/Path", () => {
  const env = {
    Path: W("C:/Windows"), PATH: W("C:/outro"), SystemRoot: W("C:/Windows"), windir: W("C:/Windows"),
    USERPROFILE: W("C:/Users/svc-cerebro"), APPDATA: "a", LOCALAPPDATA: "l", TEMP: "t", TMP: "t", PATHEXT: ".EXE",
    ComSpec: "cmd.exe", CLAUDE_CODE_GIT_BASH_PATH: W("C:/Git/bin/bash.exe"), CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-x",
    CLAUDE_CONFIG_DIR: W("C:/d/claude"),
    SUPABASE_DB_URL: "postgres://segredo", CEREBRO_SENHA_HASH: "h", CEREBRO_SESSAO_SEGREDO: "s", CEREBRO_TLS_PFX_SENHA: "p",
    ANTHROPIC_API_KEY: "k", CEREBRO_TOKENS: "web:x",
  };
  const out = envDoCli(env);
  for (const k of ["SystemRoot", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "PATHEXT", "ComSpec",
    "CLAUDE_CODE_GIT_BASH_PATH", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR"]) {
    assert.ok(k in out, k);
  }
  for (const k of ["SUPABASE_DB_URL", "CEREBRO_SENHA_HASH", "CEREBRO_SESSAO_SEGREDO", "CEREBRO_TLS_PFX_SENHA", "ANTHROPIC_API_KEY", "CEREBRO_TOKENS"]) {
    assert.ok(!(k in out), k);
  }
  assert.equal(Object.keys(out).filter((k) => k.toLowerCase() === "path").length, 1);
  assert.equal(out.DISABLE_AUTOUPDATER, "1");
  assert.ok(ENV_REPASSADAS.every((k) => !k.startsWith("CEREBRO_") && !k.startsWith("SUPABASE")));
});

test("modos: Rápido = CEREBRO_MAX_TURNS (12); Avançado = CEREBRO_MAX_TURNS_AVANCADO (25); CLI pinado vai em pathToClaudeCodeExecutable", () => {
  const mcp = criarServidorMcp({ perfil: "web", obterContexto: async () => { throw new Error("x"); }, aoUsarTool: () => {}, log: logMudo });
  const cwd = W("C:/ProgramData/NavesaCerebro/vazio");
  const config = { CEREBRO_MAX_TURNS: 12, CEREBRO_MAX_TURNS_AVANCADO: 25, CEREBRO_CWD: cwd };
  const base = { config, perfil: "web" as const, modelo: "m", abortController: new AbortController(), mcpServer: mcp, env: {} };
  assert.equal(opcoesAgente(base).maxTurns, 12);
  assert.equal(opcoesAgente({ ...base, modo: "avancado" }).maxTurns, 25);
  assert.equal(opcoesAgente(base).pathToClaudeCodeExecutable, undefined);
  assert.equal(opcoesAgente({ ...base, claudeBin: W("D:/bin/claude.exe") }).pathToClaudeCodeExecutable, W("D:/bin/claude.exe"));
  assert.equal(opcoesAgente(base).cwd, cwd);
});

test("config: defaults do servidor, cwd derivado da pasta de dados, UI só com os 3 segredos, segredo curto derruba o boot", () => {
  const c = carregarConfig({});
  assert.equal(c.CEREBRO_PORT, 8787);
  assert.equal(c.CEREBRO_HEALTH_PORT, 8788);
  assert.equal(c.CEREBRO_TIMEOUT_RAPIDO_MS, 120_000);
  assert.equal(c.CEREBRO_TIMEOUT_AVANCADO_MS, 300_000);
  assert.equal(c.CEREBRO_MAX_TURNS, 12);
  assert.equal(c.CEREBRO_MAX_TURNS_AVANCADO, 25);
  assert.deepEqual(c.tokens, []);
  assert.equal(c.CEREBRO_CWD, "/srv/cerebro/empty");
  assert.equal(uiHabilitada(c), false);

  const w = carregarConfig({
    CEREBRO_DADOS_DIR: W("C:/ProgramData/NavesaCerebro"), CEREBRO_SENHA_HASH: "scrypt:x", CEREBRO_SESSAO_SEGREDO: "z".repeat(43),
    CEREBRO_TLS_PFX: "", CEREBRO_CWD: "",
  });
  assert.match(w.CEREBRO_CWD, /NavesaCerebro[\\/]vazio$/);
  assert.equal(w.CEREBRO_TLS_PFX, undefined, "vazio no .env = ausente");
  assert.equal(uiHabilitada(w), true);
  assert.throws(() => carregarConfig({ CEREBRO_SESSAO_SEGREDO: "curto" }), /CEREBRO_SESSAO_SEGREDO/);
});
