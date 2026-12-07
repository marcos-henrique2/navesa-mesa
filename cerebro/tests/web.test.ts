/**
 * UI própria (fatia 1b): senha/sessão/rate limit, rotas HTTP com cookie + Origin + CSP,
 * streaming e persistência das conversas, Markdown sanitizado, gerar-senha.mjs.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  LimitadorLogin, LOGIN_JANELA_MS, SESSAO_MS, criarVerificadorSenha, emitirSessao, hashSenha, hashValido, lerCookie, validarSessao,
} from "@cerebro/web/auth-web";
import { RepoConversas } from "@cerebro/web/conversas";
import { RepoArquivos } from "@cerebro/web/arquivos";
import { RepoUso } from "@cerebro/web/uso";
import { CSP, criarRotasWeb, historicoParaPrompt } from "@cerebro/web/rotas";
import { criarHandler } from "@cerebro/http";
import { Semaforo } from "@cerebro/semaforo";
import { ErroCerebro } from "@cerebro/erros";
import { MAX_MENSAGENS, type EventoAgente, type ExecutorChat, type PedidoChat } from "@cerebro/contrato";
import { logMudo } from "@cerebro/log";
import { markdownParaHtml } from "../ui/markdown";
import { NoncesSso } from "@cerebro/web/sso";
import { criarTokenSso } from "@/lib/cerebro/sso-token";
import type { VerificadorSenha } from "@cerebro/web/auth-web";
import { hostsPermitidos, carregarConfig } from "@cerebro/config";

const SEGREDO = "s".repeat(40);
const SENHA = "senha-certa-123";
const SEGREDO_SSO = "z".repeat(43);

// ───── unidades ─────

test("senha: hash scrypt sem '$', verifica a certa e recusa a errada/vazia/gigante", async () => {
  const h = await hashSenha(SENHA);
  assert.ok(hashValido(h));
  assert.ok(!h.includes("$"));
  const ok = criarVerificadorSenha(h);
  assert.equal(await ok(SENHA), true);
  assert.equal(await ok("senha-errada"), false);
  assert.equal(await ok(""), false);
  assert.equal(await ok("x".repeat(600)), false);
  assert.throws(() => criarVerificadorSenha("texto-puro"));
});

test("sessão: cookie assinado; adulterado, de outro segredo, expirado ou revogado não vale", () => {
  const agora = 1_800_000_000_000;
  const { valor, sessao } = emitirSessao(SEGREDO, agora);
  assert.deepEqual(validarSessao(valor, SEGREDO, new Set(), agora + 1000), sessao);
  const [sid, exp, mac] = valor.split(".");
  assert.equal(validarSessao(`${sid}.${Number(exp) + 999999}.${mac}`, SEGREDO, new Set(), agora), null);
  assert.equal(validarSessao(valor, "outro".repeat(10), new Set(), agora), null);
  assert.equal(validarSessao(valor, SEGREDO, new Set(), agora + SESSAO_MS + 1), null);
  assert.equal(validarSessao(valor, SEGREDO, new Set([sid]), agora), null);
  assert.equal(validarSessao("lixo", SEGREDO, new Set(), agora), null);
  assert.equal(lerCookie(`a=1; cerebro_sessao=${valor}; b=2`, "cerebro_sessao"), valor);
});

test("rate limit: 5 falhas em 15 min bloqueiam 15 min; sucesso zera; janela expira", () => {
  let t = 0;
  const l = new LimitadorLogin(() => t);
  for (let i = 0; i < 4; i++) l.falhou("ip");
  assert.equal(l.bloqueio("ip"), 0);
  l.falhou("ip");
  assert.equal(l.bloqueio("ip"), LOGIN_JANELA_MS / 1000);
  assert.equal(l.bloqueio("outro-ip"), 0);
  t += LOGIN_JANELA_MS + 1;
  assert.equal(l.bloqueio("ip"), 0);
  for (let i = 0; i < 4; i++) l.falhou("ip2");
  l.sucesso("ip2");
  l.falhou("ip2");
  assert.equal(l.bloqueio("ip2"), 0);
});

test("histórico para o modelo: sem respostas com erro, no máximo MAX_MENSAGENS-1, respostas antigas encurtadas", () => {
  const msgs = Array.from({ length: 60 }, (_, i) => ({
    role: (i % 2 ? "assistant" : "user") as "user" | "assistant",
    texto: i % 2 ? "r".repeat(5000) : `p${i}`,
    em: "x",
    ...(i === 59 ? { erro: { codigo: "timeout", mensagem: "x" } } : {}),
  }));
  const h = historicoParaPrompt(msgs);
  assert.equal(h.length, MAX_MENSAGENS - 1);
  assert.ok(h[0].content.length < 4100 || h[0].role === "user");
  assert.ok(h.some((m) => m.content.endsWith("[…resposta antiga encurtada]")));
  assert.equal(h.at(-1)?.content, "p58", "resposta com erro fica fora");
  assert.equal(h.at(-2)?.content.length, 5000, "as últimas ficam inteiras");
});

test("markdown: <script>, HTML cru, handlers e links javascript: não passam", () => {
  const html = markdownParaHtml([
    "**R$ 1.234,56** e <script>alert(1)</script>",
    "<img src=x onerror=alert(1)>",
    "[clique](javascript:alert(1)) e [site](https://evil.example)",
    "![x](https://evil.example/p.png)",
    "| a | b |\n|---|---|\n| <b>1</b> | 2 |",
  ].join("\n\n"));
  assert.ok(!/<script/i.test(html));
  assert.ok(!/<img/i.test(html));
  assert.ok(!/<a\s/i.test(html));
  assert.ok(!/href=/i.test(html));
  assert.ok(!/<b>/.test(html));
  assert.match(html, /<strong>R\$ 1\.234,56<\/strong>/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /<table>/);
  assert.match(html, /clique/);
});

test("gerar-senha.mjs: hash no stdout aceito pelo verificador do servidor; senha curta recusada", () => {
  const script = join(fileURLToPath(new URL(".", import.meta.url)), "..", "deploy", "windows", "gerar-senha.mjs");
  const r = spawnSync(process.execPath, [script], { input: `${SENHA}\n`, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const h = r.stdout.trim();
  assert.ok(hashValido(h));
  return criarVerificadorSenha(h)(SENHA).then((ok) => {
    assert.equal(ok, true);
    const curta = spawnSync(process.execPath, [script], { input: "curta\n", encoding: "utf8" });
    assert.notEqual(curta.status, 0);
    assert.equal(curta.stdout, "");
  });
});

// ───── HTTP ─────

type Ambiente = {
  url: string;
  host: string;
  dir: string;
  servidor: Server;
  pedidos: PedidoChat[];
  perfis: string[];
  fechar: () => Promise<void>;
};

type OpcoesSubir = {
  executor?: ExecutorChat;
  maxPerguntasDia?: number;
  dir?: string;
  verificarSenha?: VerificadorSenha;
  hostsPermitidos?: (porta: number) => string[];
  sso?: { emails: string[]; agora?: () => number };
};

async function subir(opts: OpcoesSubir = {}): Promise<Ambiente> {
  const dir = opts.dir ?? await mkdtemp(join(tmpdir(), "cerebro-web-"));
  const ui = join(dir, "ui");
  await mkdir(join(ui, "assets"), { recursive: true });
  await writeFile(join(ui, "index.html"), "<!doctype html><title>x</title>");
  await writeFile(join(ui, "assets", "app.js"), "console.log(1)");
  const pedidos: PedidoChat[] = [];
  const perfis: string[] = [];
  const executor: ExecutorChat = opts.executor ?? (({ pedido, perfil }) => {
    pedidos.push(pedido);
    perfis.push(perfil);
    return {
      modelo: pedido.modelo === "avancado" ? "sonnet" : "haiku",
      eventos: (async function* (): AsyncGenerator<EventoAgente> {
        yield { tipo: "tool", nome: "mcp__navesa__resumo_estoque", fase: "inicio" };
        yield { tipo: "tool", nome: "mcp__navesa__resumo_estoque", fase: "fim", ms: 3 };
        yield { tipo: "delta", texto: "Olá, " };
        yield { tipo: "arquivo", arquivo: { id: "a".repeat(32), nome: "x.xlsx", formato: "xlsx", linhas: 3 } };
        yield { tipo: "delta", texto: "mundo." };
        yield { tipo: "done", turns: 2, duracaoMs: 10, usage: { entrada: 100, saida: 20 } };
      })(),
    };
  });
  const semaforo = new Semaforo(2, 4, 1000);
  // Porta só é conhecida depois do listen: sobe antes e liga o handler depois.
  let handler: Parameters<typeof createServer>[1] = (_q, r) => r.end();
  const servidor = createServer((q, r) => handler?.(q, r));
  await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", r));
  const porta = (servidor.address() as AddressInfo).port;
  const host = `127.0.0.1:${porta}`;
  const hosts = opts.hostsPermitidos?.(porta) ?? [];
  const { rotas } = criarRotasWeb({
    verificarSenha: opts.verificarSenha ?? criarVerificadorSenha(await hashSenha(SENHA)),
    segredoSessao: SEGREDO,
    limitador: new LimitadorLogin(),
    conversas: new RepoConversas(join(dir, "conversas")),
    arquivos: new RepoArquivos(join(dir, "relatorios")),
    uso: new RepoUso(join(dir, "uso")),
    executor,
    semaforo,
    timeouts: { rapido: 5_000, avancado: 5_000 },
    maxPerguntasDia: opts.maxPerguntasDia ?? 0,
    status: async () => ({ ok: true, claude: { logado: true } }),
    uiDir: ui,
    https: false,
    log: logMudo,
    pingMs: 20,
    hostsPermitidos: hosts,
    ...(opts.sso ? {
      sso: {
        segredo: SEGREDO_SSO,
        emails: new Set(opts.sso.emails),
        nonces: new NoncesSso(opts.sso.agora),
        limitador: new LimitadorLogin(opts.sso.agora),
      },
      agora: opts.sso.agora,
    } : {}),
  });
  handler = criarHandler({
    autenticar: () => null, semaforo, executor, timeoutMs: 5_000, log: logMudo, health: async () => ({ ok: true }),
  }, rotas);
  return {
    url: `http://${host}`, host, dir, servidor, pedidos, perfis,
    fechar: async () => {
      await new Promise<void>((r) => servidor.close(() => r()));
      if (!opts.dir) await rm(dir, { recursive: true, force: true });
    },
  };
}

function cliente(a: Ambiente) {
  let cookie = "";
  const req = async (metodo: string, caminho: string, corpo?: unknown, extra: Record<string, string> = {}) => {
    const r = await fetch(a.url + caminho, {
      method: metodo,
      headers: {
        ...(metodo !== "GET" ? { origin: a.url } : {}),
        ...(cookie ? { cookie } : {}),
        ...(corpo !== undefined ? { "content-type": "application/json" } : {}),
        ...extra,
      },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
    });
    const sc = r.headers.get("set-cookie");
    if (sc) {
      const v = /cerebro_sessao=([^;]*)/.exec(sc)?.[1] ?? "";
      cookie = v ? `cerebro_sessao=${v}` : "";
    }
    return r;
  };
  return { req, entrar: () => req("POST", "/auth/login", { senha: SENHA }), temCookie: () => !!cookie };
}

/** Lê um SSE inteiro: [evento, dados][] (comentários ': ping' contados à parte). */
async function lerSse(r: Response) {
  const texto = await r.text();
  const eventos: [string, unknown][] = [];
  let pings = 0;
  for (const bloco of texto.split("\n\n").filter(Boolean)) {
    if (bloco.startsWith(":")) { pings++; continue; }
    const ev = /^event: (.*)$/m.exec(bloco)?.[1] ?? "";
    const data = /^data: (.*)$/m.exec(bloco)?.[1] ?? "null";
    eventos.push([ev, JSON.parse(data)]);
  }
  return { eventos, pings };
}

test("http: sem cookie toda /api/* dá 401; estáticos e /auth/eu respondem com CSP e cabeçalhos de segurança", async () => {
  const a = await subir();
  try {
    for (const [m, p] of [["GET", "/api/conversas"], ["GET", "/api/status"], ["POST", "/api/conversas"], ["GET", `/api/arquivos/${"a".repeat(32)}`], ["DELETE", `/api/conversas/${"b".repeat(32)}`]]) {
      const r = await fetch(a.url + p, { method: m, headers: { origin: a.url } });
      assert.equal(r.status, 401, `${m} ${p}`);
    }
    const home = await fetch(a.url + "/");
    assert.equal(home.status, 200);
    assert.equal(home.headers.get("content-security-policy"), CSP);
    assert.match(CSP, /default-src 'self'/);
    assert.ok(!/unsafe-inline/.test(CSP));
    assert.equal(home.headers.get("x-frame-options"), "DENY");
    assert.equal(home.headers.get("x-content-type-options"), "nosniff");
    assert.equal(home.headers.get("referrer-policy"), "no-referrer");
    const js = await fetch(a.url + "/assets/app.js");
    assert.match(js.headers.get("content-type") ?? "", /javascript/);
    assert.equal((await fetch(a.url + "/assets/..%2F..%2Fsegredo")).status, 404);
    assert.deepEqual(await (await fetch(a.url + "/auth/eu")).json(), { logado: false });
    // /health segue sem auth e /v1 continua exigindo Bearer
    assert.equal((await fetch(a.url + "/health")).status, 200);
    assert.equal((await fetch(a.url + "/v1/health")).status, 401);
  } finally {
    await a.fechar();
  }
});

test("http: login → cookie HttpOnly/Secure/SameSite=Strict; Origin diferente ou ausente dá 403; logout revoga", async () => {
  const a = await subir();
  try {
    const c = cliente(a);
    const semOrigem = await fetch(a.url + "/auth/login", { method: "POST", body: JSON.stringify({ senha: SENHA }), headers: { "content-type": "application/json" } });
    assert.equal(semOrigem.status, 403);
    const r = await c.entrar();
    assert.equal(r.status, 200);
    const sc = r.headers.get("set-cookie") ?? "";
    assert.match(sc, /HttpOnly/);
    assert.match(sc, /Secure/);
    assert.match(sc, /SameSite=Strict/);
    assert.equal((await c.req("GET", "/api/conversas")).status, 200);

    const outra = await c.req("POST", "/api/conversas", {}, { origin: "http://evil.example" });
    assert.equal(outra.status, 403);
    const crossSite = await c.req("POST", "/api/conversas", {}, { "sec-fetch-site": "cross-site" });
    assert.equal(crossSite.status, 403);

    const antes = await c.req("GET", "/auth/eu");
    assert.deepEqual(await antes.json(), { logado: true });
    // guarda o cookie antigo para provar a revogação
    const cookieAntigo = `cerebro_sessao=${/cerebro_sessao=([^;]*)/.exec(sc)?.[1]}`;
    assert.equal((await c.req("POST", "/auth/logout", {})).status, 200);
    const depois = await fetch(a.url + "/api/conversas", { headers: { cookie: cookieAntigo } });
    assert.equal(depois.status, 401);
  } finally {
    await a.fechar();
  }
});

test("http: 5 senhas erradas bloqueiam (429 com retry-after), inclusive a senha certa depois", async () => {
  const a = await subir();
  try {
    const c = cliente(a);
    const status: number[] = [];
    for (let i = 0; i < 5; i++) status.push((await c.req("POST", "/auth/login", { senha: "errada-" + i })).status);
    assert.deepEqual(status, [401, 401, 401, 401, 429]);
    const certa = await c.entrar();
    assert.equal(certa.status, 429);
    assert.ok(Number(certa.headers.get("retry-after")) > 800);
    assert.equal(c.temCookie(), false);
  } finally {
    await a.fechar();
  }
});

test("http: pergunta faz streaming (meta → tool → delta → arquivo → done), grava a conversa e conta o uso", async () => {
  const a = await subir();
  try {
    const c = cliente(a);
    await c.entrar();
    const conv = (await (await c.req("POST", "/api/conversas", {})).json() as { conversa: { id: string } }).conversa;
    const r = await c.req("POST", `/api/conversas/${conv.id}/mensagens`, { texto: "Quantos carros parados?", modo: "avancado" });
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type") ?? "", /text\/event-stream/);
    assert.equal(r.headers.get("content-security-policy"), CSP);
    const { eventos } = await lerSse(r);
    assert.deepEqual(eventos.map(([e]) => e), ["meta", "tool", "tool", "delta", "arquivo", "delta", "done"]);
    assert.deepEqual(eventos[0][1], { requestId: (eventos[0][1] as { requestId: string }).requestId, modelo: "sonnet", modo: "avancado" });
    assert.equal(a.pedidos[0].modelo, "avancado");
    assert.equal(a.pedidos[0].messages.at(-1)?.content, "Quantos carros parados?");

    const det = await (await c.req("GET", `/api/conversas/${conv.id}`)).json() as { conversa: { titulo: string }; mensagens: { role: string; texto: string; arquivos?: unknown[] }[] };
    assert.equal(det.conversa.titulo, "Quantos carros parados?");
    assert.deepEqual(det.mensagens.map((m) => [m.role, m.texto]), [["user", "Quantos carros parados?"], ["assistant", "Olá, mundo."]]);
    assert.equal(det.mensagens[1].arquivos?.length, 1);

    // segunda pergunta leva o histórico
    await lerSse(await c.req("POST", `/api/conversas/${conv.id}/mensagens`, { texto: "E na Aeroporto?" }));
    assert.deepEqual(a.pedidos[1].messages.map((m) => m.role), ["user", "assistant", "user"]);
    assert.equal(a.pedidos[1].modelo, "rapido");

    const st = await (await c.req("GET", "/api/status")).json() as { uso: { perguntas: number; avancado: number; rapido: number; tokensEntrada: number } };
    assert.equal(st.uso.perguntas, 2);
    assert.equal(st.uso.avancado, 1);
    assert.equal(st.uso.tokensEntrada, 200);
  } finally {
    await a.fechar();
  }
});

test("http: conversa sobrevive a restart (repo novo na mesma pasta); renomear e apagar", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cerebro-web-"));
  try {
    const a = await subir({ dir });
    const c = cliente(a);
    await c.entrar();
    const conv = (await (await c.req("POST", "/api/conversas", {})).json() as { conversa: { id: string } }).conversa;
    await lerSse(await c.req("POST", `/api/conversas/${conv.id}/mensagens`, { texto: "pergunta 1" }));
    await a.fechar();

    const b = await subir({ dir });
    const c2 = cliente(b);
    await c2.entrar();
    const lista = await (await c2.req("GET", "/api/conversas")).json() as { conversas: { id: string; mensagens: number }[] };
    assert.equal(lista.conversas.length, 1);
    assert.equal(lista.conversas[0].mensagens, 2);
    assert.equal((await c2.req("PATCH", `/api/conversas/${conv.id}`, { titulo: "Parados" })).status, 200);
    const det = await (await c2.req("GET", `/api/conversas/${conv.id}`)).json() as { conversa: { titulo: string } };
    assert.equal(det.conversa.titulo, "Parados");
    assert.equal((await c2.req("DELETE", `/api/conversas/${conv.id}`)).status, 200);
    assert.equal((await c2.req("GET", `/api/conversas/${conv.id}`)).status, 404);
    assert.equal((await c2.req("GET", "/api/conversas/..%2F..%2Fx")).status, 404);
    await b.fechar();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("http: Claude sem login vira evento error com código próprio, fica gravado e acende o banner do /api/status", async () => {
  const a = await subir({
    executor: () => ({
      modelo: "haiku",
      eventos: (async function* (): AsyncGenerator<EventoAgente> {
        throw new ErroCerebro("claude_nao_logado", "Claude sem login válido no cérebro (token vencido ou inválido).");
      })(),
    }),
  });
  try {
    const c = cliente(a);
    await c.entrar();
    const conv = (await (await c.req("POST", "/api/conversas", {})).json() as { conversa: { id: string } }).conversa;
    const { eventos } = await lerSse(await c.req("POST", `/api/conversas/${conv.id}/mensagens`, { texto: "oi" }));
    assert.deepEqual(eventos.map(([e]) => e), ["meta", "error"]);
    assert.equal((eventos[1][1] as { codigo: string }).codigo, "claude_nao_logado");
    const st = await (await c.req("GET", "/api/status")).json() as { claude: { semLogin: boolean } };
    assert.equal(st.claude.semLogin, true);
    const det = await (await c.req("GET", `/api/conversas/${conv.id}`)).json() as { mensagens: { erro?: { codigo: string } }[] };
    assert.equal(det.mensagens[1].erro?.codigo, "claude_nao_logado");
  } finally {
    await a.fechar();
  }
});

test("http: keepalive ': ping' durante resposta longa; limite diário opcional dá 429", async () => {
  const a = await subir({
    maxPerguntasDia: 1,
    executor: () => ({
      modelo: "haiku",
      eventos: (async function* (): AsyncGenerator<EventoAgente> {
        await new Promise((r) => setTimeout(r, 120));
        yield { tipo: "delta", texto: "ok" };
        yield { tipo: "done", turns: 1, duracaoMs: 120 };
      })(),
    }),
  });
  try {
    const c = cliente(a);
    await c.entrar();
    const conv = (await (await c.req("POST", "/api/conversas", {})).json() as { conversa: { id: string } }).conversa;
    const { pings } = await lerSse(await c.req("POST", `/api/conversas/${conv.id}/mensagens`, { texto: "oi" }));
    assert.ok(pings >= 2, `pings: ${pings}`);
    const r = await c.req("POST", `/api/conversas/${conv.id}/mensagens`, { texto: "de novo" });
    assert.equal(r.status, 429);
    assert.equal((await r.json() as { codigo: string }).codigo, "limite_diario");
  } finally {
    await a.fechar();
  }
});

test("http: download de arquivo gerado com Content-Disposition; id inválido/inexistente dá 404", async () => {
  const a = await subir();
  try {
    const c = cliente(a);
    await c.entrar();
    const repo = new RepoArquivos(join(a.dir, "relatorios"));
    const info = await repo.salvar({ nomeBase: "parados", formato: "csv", conteudo: Buffer.from("a;b\r\n"), linhas: 1 });
    const r = await c.req("GET", `/api/arquivos/${info.id}`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-disposition") ?? "", /attachment; filename="parados-\d{8}-\d{4}\.csv"/);
    assert.equal(await r.text(), "a;b\r\n");
    assert.equal((await c.req("GET", `/api/arquivos/${"f".repeat(32)}`)).status, 404);
    assert.equal((await c.req("GET", "/api/arquivos/..%5C..%5Csegredos")).status, 404);
  } finally {
    await a.fechar();
  }
});

// ───── review Quinn: concorrência no login, Host, perfil, SSO ─────

test("http: 20 logins simultâneos com senha errada fazem no máximo 5 verificações (tentativa em voo conta)", async () => {
  let verificacoes = 0;
  const a = await subir({
    verificarSenha: async () => {
      verificacoes++;
      await new Promise((r) => setTimeout(r, 50)); // scrypt lento: todas chegam antes da 1ª terminar
      return false;
    },
  });
  try {
    const c = cliente(a);
    const st = await Promise.all(Array.from({ length: 20 }, (_, i) => c.req("POST", "/auth/login", { senha: `x${i}` }).then((r) => r.status)));
    assert.ok(verificacoes <= 5, `verificou ${verificacoes} vezes`);
    assert.equal(st.filter((s) => s === 429).length, 20 - st.filter((s) => s === 401).length);
    assert.ok(st.filter((s) => s === 401).length <= 4);
  } finally {
    await a.fechar();
  }
});

test("rate limit: tentar() reserva antes de verificar; sucesso depois zera", () => {
  const l = new LimitadorLogin(() => 0);
  for (let i = 0; i < 5; i++) assert.equal(l.tentar("ip"), 0);
  assert.ok(l.tentar("ip") > 0);
  const l2 = new LimitadorLogin(() => 0);
  l2.tentar("ip");
  l2.sucesso("ip");
  for (let i = 0; i < 5; i++) assert.equal(l2.tentar("ip"), 0);
});

test("http: Host fora da allowlist dá 421 (DNS rebinding); Host certo passa", async () => {
  const a = await subir({ hostsPermitidos: (p) => [`127.0.0.1:${p}`] });
  try {
    const ok = await fetch(a.url + "/auth/eu");
    assert.equal(ok.status, 200);
    const { request } = await import("node:http");
    const status = await new Promise<number>((res, rej) => {
      const r = request(a.url + "/auth/eu", { headers: { host: "rebind.evil.example" } }, (s) => { s.resume(); res(s.statusCode ?? 0); });
      r.on("error", rej);
      r.end();
    });
    assert.equal(status, 421);
  } finally {
    await a.fechar();
  }
});

test("config: hosts permitidos padrão = CEREBRO_HOST:PORT; 0.0.0.0 desliga; lista explícita vence", () => {
  const base = { CEREBRO_HOST: "172.16.0.92", CEREBRO_PORT: "8787" };
  assert.deepEqual(hostsPermitidos(carregarConfig(base)), ["172.16.0.92:8787"]);
  assert.deepEqual(hostsPermitidos(carregarConfig({ ...base, CEREBRO_HOST: "0.0.0.0" })), []);
  assert.deepEqual(hostsPermitidos(carregarConfig({ ...base, CEREBRO_HOSTS_PERMITIDOS: "a:1, b:2" })), ["a:1", "b:2"]);
  assert.throws(() => carregarConfig({ ...base, CEREBRO_SSO_SEGREDO: "curto" }), /CEREBRO_SSO_SEGREDO/);
});

test("http: a UI chama o executor com perfil web-lan (SQL/exportação); /v1/chat segue no perfil web", async () => {
  const a = await subir();
  try {
    const c = cliente(a);
    await c.entrar();
    const conv = await (await c.req("POST", "/api/conversas", {})).json() as { conversa: { id: string } };
    await (await c.req("POST", `/api/conversas/${conv.conversa.id}/mensagens`, { texto: "oi" })).text();
    assert.deepEqual(a.perfis, ["web-lan"]);
  } finally {
    await a.fechar();
  }
});

test("http SSO: /entrar serve a UI; token válido vira o mesmo cookie de sessão; reuso, expirado, adulterado e e-mail fora da lista recusados", async () => {
  let t = Date.now();
  const a = await subir({ sso: { emails: ["marcos@navesa.com.br"], agora: () => t } });
  try {
    const entrada = await fetch(a.url + "/entrar");
    assert.equal(entrada.status, 200);
    assert.equal(entrada.headers.get("content-security-policy"), CSP);

    const token = criarTokenSso({ email: "Marcos@Navesa.com.br", segredo: SEGREDO_SSO, agora: t });
    const c = cliente(a);
    // sem Origin (navegação de outro site) não vale
    const semOrigem = await fetch(a.url + "/api/sso", { method: "POST", body: JSON.stringify({ token }), headers: { "content-type": "application/json" } });
    assert.equal(semOrigem.status, 403);
    const r = await c.req("POST", "/api/sso", { token });
    assert.equal(r.status, 200);
    assert.match(r.headers.get("set-cookie") ?? "", /cerebro_sessao=.*HttpOnly.*Secure.*SameSite=Strict/);
    assert.deepEqual(await (await c.req("GET", "/auth/eu")).json(), { logado: true });
    assert.equal((await c.req("GET", "/api/conversas")).status, 200);

    const outro = cliente(a);
    const reuso = await outro.req("POST", "/api/sso", { token });
    assert.equal(reuso.status, 401);
    assert.equal((await reuso.json() as { codigo: string }).codigo, "sso_invalido");
    assert.equal(outro.temCookie(), false);

    const fora = await outro.req("POST", "/api/sso", { token: criarTokenSso({ email: "alguem@navesa.com.br", segredo: SEGREDO_SSO, agora: t }) });
    assert.equal(fora.status, 403);
    assert.equal((await fora.json() as { codigo: string }).codigo, "sso_sem_permissao");

    const [p, mac] = criarTokenSso({ email: "marcos@navesa.com.br", segredo: SEGREDO_SSO, agora: t }).split(".");
    const adulterado = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, "base64url").toString()), email: "marcos@navesa.com.br " })).toString("base64url");
    assert.equal((await outro.req("POST", "/api/sso", { token: `${adulterado}.${mac}` })).status, 401);

    const velho = criarTokenSso({ email: "marcos@navesa.com.br", segredo: SEGREDO_SSO, agora: t });
    t += 61_000;
    assert.equal((await outro.req("POST", "/api/sso", { token: velho })).status, 401);
    // 5 recusas no mesmo IP: bloqueia como o login por senha
    assert.equal((await outro.req("POST", "/api/sso", { token: velho })).status, 429);
    assert.equal(outro.temCookie(), false);
  } finally {
    await a.fechar();
  }
});

test("http SSO: sem configuração a rota responde 404 e o login por senha continua", async () => {
  const a = await subir();
  try {
    const c = cliente(a);
    const token = criarTokenSso({ email: "marcos@navesa.com.br", segredo: SEGREDO_SSO });
    assert.equal((await c.req("POST", "/api/sso", { token })).status, 404);
    assert.equal((await c.entrar()).status, 200);
  } finally {
    await a.fechar();
  }
});
