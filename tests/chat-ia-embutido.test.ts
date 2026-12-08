import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ESPERA_CARREGAR_MS,
  MENSAGEM_MAX_CHARS,
  diretivaFrameSrc,
  origemCerebro,
  urlIframeValida,
  validarMensagemCerebro,
} from "@/lib/cerebro/embed";
import { emitirEntradaCerebro, responderSsoEmbed } from "@/lib/cerebro/sso-entrada";
import { urlEntradaCerebro, verificarTokenSso } from "@/lib/cerebro/sso-token";

const CEREBRO = "https://172.16.0.92:8787";
const SEGREDO = "k".repeat(43);
const ENV = { segredo: SEGREDO, base: CEREBRO };
const USUARIO = { email: "Marcos@Navesa.com.br", email_confirmed_at: "2026-01-01T00:00:00Z" };
const T0 = 1_800_000_000_000;

describe("Chat IA embutido: origem do cérebro e CSP frame-src", () => {
  it("origem só https (ou http em localhost); inválida ou ausente = null", () => {
    assert.equal(origemCerebro(`${CEREBRO}/qualquer?x=1`), CEREBRO);
    assert.equal(origemCerebro("http://localhost:8787"), "http://localhost:8787");
    for (const ruim of [undefined, "", "http://172.16.0.92:8787", "javascript:alert(1)", "https://u:s@172.16.0.92:8787", "lixo"]) {
      assert.equal(origemCerebro(ruim), null, String(ruim));
    }
  });

  it("frame-src libera só o próprio site e a origem do cérebro", () => {
    assert.equal(diretivaFrameSrc(CEREBRO), `frame-src 'self' ${CEREBRO}`);
    assert.equal(diretivaFrameSrc(undefined), "frame-src 'self'");
    assert.equal(diretivaFrameSrc("http://172.16.0.92:8787"), "frame-src 'self'");
  });

  it("URL do iframe só aceita a origem do cérebro", () => {
    assert.equal(urlIframeValida(`${CEREBRO}/entrar?embed=1#t=abc`, CEREBRO), true);
    assert.equal(urlIframeValida("https://evil.example/entrar", CEREBRO), false);
    assert.equal(urlIframeValida("javascript:alert(1)", CEREBRO), false);
    assert.equal(urlIframeValida(42, CEREBRO), false);
    assert.equal(urlIframeValida(`${CEREBRO}/x`, null), false);
  });

  it("espera 8 s pelo cerebro:carregou", () => {
    assert.equal(ESPERA_CARREGAR_MS, 8_000);
  });
});

describe("Chat IA embutido: validação do postMessage", () => {
  const janela = { nome: "iframe" };
  const esperado = { origem: CEREBRO, janela };

  it("aceita tipo da allowlist vindo da origem e da janela do iframe", () => {
    assert.deepEqual(validarMensagemCerebro({ origin: CEREBRO, source: janela, data: { tipo: "cerebro:carregou" } }, esperado), { tipo: "cerebro:carregou" });
    assert.deepEqual(
      validarMensagemCerebro({ origin: CEREBRO, source: janela, data: { tipo: "cerebro:erro_sso", mensagem: "  E-mail\nfora da lista " } }, esperado),
      { tipo: "cerebro:erro_sso", mensagem: "E-mail fora da lista" },
    );
  });

  it("ignora outra origem, outra janela, tipo desconhecido e payload estranho", () => {
    const base = { origin: CEREBRO, source: janela, data: { tipo: "cerebro:pronto" } };
    assert.equal(validarMensagemCerebro({ ...base, origin: "https://evil.example" }, esperado), null);
    assert.equal(validarMensagemCerebro({ ...base, origin: "https://172.16.0.92:8788" }, esperado), null);
    assert.equal(validarMensagemCerebro({ ...base, source: { nome: "outra" } }, esperado), null);
    assert.equal(validarMensagemCerebro({ ...base, source: null }, { origem: CEREBRO, janela: null }), null, "sem iframe montado");
    assert.equal(validarMensagemCerebro(base, { origem: null, janela }), null, "sem cérebro configurado");
    for (const data of [null, "cerebro:pronto", { tipo: "cerebro:navegar" }, { tipo: "cerebro:pronto", mensagem: 1 }, { tipo: ["cerebro:pronto"] }]) {
      assert.equal(validarMensagemCerebro({ ...base, data }, esperado), null, JSON.stringify(data));
    }
  });

  it("mensagem longa é truncada (vira texto, nunca HTML)", () => {
    const m = validarMensagemCerebro({ origin: CEREBRO, source: janela, data: { tipo: "cerebro:erro_sso", mensagem: "<b>x</b>".repeat(100) } }, esperado);
    assert.equal(m?.mensagem?.length, MENSAGEM_MAX_CHARS);
  });
});

describe("Chat IA embutido: POST /api/cerebro/sso-embed", () => {
  it("200 com { url } embed (token no fragmento), sem cache", async () => {
    const r = responderSsoEmbed({ user: USUARIO, env: ENV, secFetchSite: "same-origin", agora: T0 });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.equal(r.headers.get("referrer-policy"), "no-referrer");
    const { url } = (await r.json()) as { url: string };
    assert.match(url, /^https:\/\/172\.16\.0\.92:8787\/entrar\?embed=1#t=/);
    const token = decodeURIComponent(url.split("#t=")[1]);
    assert.equal(verificarTokenSso(token, SEGREDO, T0)?.email, "marcos@navesa.com.br");
  });

  it("401 sem login, 403 sem e-mail/não confirmado ou de outro site, 503 sem configuração", async () => {
    const casos: [Parameters<typeof responderSsoEmbed>[0], number][] = [
      [{ user: null, env: ENV, secFetchSite: null }, 401],
      [{ user: { email: null, email_confirmed_at: "x" }, env: ENV, secFetchSite: null }, 403],
      [{ user: { email: "a@b.c", email_confirmed_at: null }, env: ENV, secFetchSite: null }, 403],
      [{ user: USUARIO, env: ENV, secFetchSite: "cross-site" }, 403],
      [{ user: USUARIO, env: { base: CEREBRO, segredo: "curto" }, secFetchSite: null }, 503],
      [{ user: USUARIO, env: { segredo: SEGREDO }, secFetchSite: null }, 503],
      [{ user: USUARIO, env: { segredo: SEGREDO, base: "http://172.16.0.92:8787" }, secFetchSite: null }, 503],
    ];
    for (const [args, status] of casos) {
      const r = responderSsoEmbed(args);
      assert.equal(r.status, status, JSON.stringify(args));
      assert.equal(r.headers.get("cache-control"), "no-store");
      const corpo = (await r.json()) as { url?: string; mensagem?: string };
      assert.equal(corpo.url, undefined);
      assert.ok(corpo.mensagem);
    }
  });

  it("GET /api/cerebro/sso (nova aba) usa as mesmas checagens, sem ?embed=1", () => {
    const r = emitirEntradaCerebro(USUARIO, ENV, false, T0);
    assert.ok(r.ok);
    assert.match(r.url, /^https:\/\/172\.16\.0\.92:8787\/entrar#t=/);
    assert.deepEqual(emitirEntradaCerebro(null, ENV, false), { ok: false, status: 401, mensagem: "Faça login no Navesa Mesa para abrir o Chat IA." });
  });

  it("urlEntradaCerebro: embed acrescenta ?embed=1 antes do fragmento", () => {
    assert.equal(urlEntradaCerebro(CEREBRO, "a.b", true), `${CEREBRO}/entrar?embed=1#t=a.b`);
    assert.equal(urlEntradaCerebro(CEREBRO, "a.b"), `${CEREBRO}/entrar#t=a.b`);
  });
});
