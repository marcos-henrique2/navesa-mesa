import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { destinoPosLogin } from "@/lib/navigation/destino-login";

const ORIGEM = "https://mesa.navesa.com.br";

describe("destino depois do login (?next=)", () => {
  it("caminho do próprio site passa, com query e hash", () => {
    assert.deepEqual(destinoPosLogin("/veiculos?loja=2#topo", ORIGEM), { caminho: "/veiculos?loja=2#topo", navegacaoCompleta: false });
    assert.deepEqual(destinoPosLogin("/", ORIGEM), { caminho: "/", navegacaoCompleta: false });
  });

  it("open redirect vira /", () => {
    for (const ruim of [
      "//evil.com", "/\\evil.com", "/\\/evil.com", "/\t/evil.com", "/\n/evil.com",
      "https://evil.com", "http:evil.com", "javascript:alert(1)", "evil.com", "", " /x",
    ]) {
      assert.deepEqual(destinoPosLogin(ruim, ORIGEM), { caminho: "/", navegacaoCompleta: false }, JSON.stringify(ruim));
    }
    assert.deepEqual(destinoPosLogin(null, ORIGEM).caminho, "/");
  });

  it("/api/* (SSO do Chat IA) pede navegação completa", () => {
    assert.deepEqual(destinoPosLogin("/api/cerebro/sso", ORIGEM), { caminho: "/api/cerebro/sso", navegacaoCompleta: true });
    assert.equal(destinoPosLogin("/apis", ORIGEM).navegacaoCompleta, false);
  });
});
