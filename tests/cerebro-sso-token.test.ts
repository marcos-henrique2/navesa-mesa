import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  SSO_VALIDADE_MAX_MS,
  criarTokenSso,
  parseEmailsSso,
  urlEntradaCerebro,
  verificarTokenSso,
} from "@/lib/cerebro/sso-token";

const SEGREDO = "k".repeat(43);
const T0 = 1_800_000_000_000;

describe("SSO site → cérebro: token HMAC de 60 s", () => {
  it("emite e verifica; e-mail normalizado; exp no máximo 60 s", () => {
    const tok = criarTokenSso({ email: " Marcos@Navesa.com.br ", segredo: SEGREDO, agora: T0, validadeMs: 10 * 60_000 });
    const v = verificarTokenSso(tok, SEGREDO, T0 + 1_000);
    assert.ok(v);
    assert.equal(v.email, "marcos@navesa.com.br");
    assert.equal(v.exp, T0 + SSO_VALIDADE_MAX_MS);
    assert.match(v.nonce, /^[A-Za-z0-9_-]{24}$/);
    // dois tokens nunca têm o mesmo nonce
    assert.notEqual(verificarTokenSso(criarTokenSso({ email: "a@b.c", segredo: SEGREDO, agora: T0 }), SEGREDO, T0)?.nonce, v.nonce);
  });

  it("expirado não vale", () => {
    const tok = criarTokenSso({ email: "a@b.c", segredo: SEGREDO, agora: T0 });
    assert.equal(verificarTokenSso(tok, SEGREDO, T0 + SSO_VALIDADE_MAX_MS), null);
    assert.equal(verificarTokenSso(tok, SEGREDO, T0 + SSO_VALIDADE_MAX_MS + 1), null);
  });

  it("adulterado (payload, assinatura ou outro segredo) não vale", () => {
    const tok = criarTokenSso({ email: "a@b.c", segredo: SEGREDO, agora: T0 });
    const [p, mac] = tok.split(".");
    const outroEmail = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, "base64url").toString()), email: "chefe@b.c" })).toString("base64url");
    assert.equal(verificarTokenSso(`${outroEmail}.${mac}`, SEGREDO, T0), null);
    const macTrocado = (mac[0] === "A" ? "B" : "A") + mac.slice(1);
    assert.equal(verificarTokenSso(`${p}.${macTrocado}`, SEGREDO, T0), null);
    assert.equal(verificarTokenSso(tok, "x".repeat(43), T0), null);
    for (const lixo of ["", "a", "a.b.c", `${p}.`, `.${mac}`, 42, null, "x".repeat(5_000)]) {
      assert.equal(verificarTokenSso(lixo, SEGREDO, T0), null, String(lixo).slice(0, 20));
    }
  });

  it("exp forjado longe no futuro é recusado mesmo com assinatura (segredo vazado não gera token eterno)", () => {
    const tok = criarTokenSso({ email: "a@b.c", segredo: SEGREDO, agora: T0 + 10 * 60_000 });
    assert.equal(verificarTokenSso(tok, SEGREDO, T0), null);
  });

  it("segredo curto é recusado nos dois lados", () => {
    assert.throws(() => criarTokenSso({ email: "a@b.c", segredo: "curto" }));
    assert.equal(verificarTokenSso("a.b", "curto"), null);
  });

  it("allowlist de e-mails: vírgula/ponto e vírgula/espaço, sem caixa", () => {
    assert.deepEqual([...parseEmailsSso(" A@x.com, b@x.com;C@X.COM \n")], ["a@x.com", "b@x.com", "c@x.com"]);
    assert.equal(parseEmailsSso(undefined).size, 0);
  });

  it("URL de entrada: token no fragmento de /entrar; só https (http só em localhost)", () => {
    assert.equal(urlEntradaCerebro("https://172.16.0.92:8787/qualquer?x=1", "a.b"), "https://172.16.0.92:8787/entrar#t=a.b");
    assert.equal(urlEntradaCerebro("http://127.0.0.1:8787", "a.b"), "http://127.0.0.1:8787/entrar#t=a.b");
    assert.equal(urlEntradaCerebro("http://172.16.0.92:8787", "a.b"), null);
    assert.equal(urlEntradaCerebro("javascript:alert(1)", "a.b"), null);
    assert.equal(urlEntradaCerebro("https://u:p@172.16.0.92", "a.b"), null);
    assert.equal(urlEntradaCerebro("", "a.b"), null);
  });
});
