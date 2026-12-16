import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { decidirAcaoSessao } from "@/lib/store/sessao-inventario";

const inicial = { usuarioCarregado: null, loadingState: "loading" as const };

describe("decidirAcaoSessao (carga do inventário guiada pela sessão)", () => {
  it("página aberta já logada: INITIAL_SESSION com usuário carrega", () => {
    assert.equal(decidirAcaoSessao("INITIAL_SESSION", "u1", inicial), "carregar");
  });

  it("/login sem sessão: INITIAL_SESSION vazio marca sem-sessão (não consulta o banco)", () => {
    assert.equal(decidirAcaoSessao("INITIAL_SESSION", null, inicial), "sem-sessao");
  });

  it("bug do login: depois do erro de sem-sessão, SIGNED_IN carrega", () => {
    assert.equal(decidirAcaoSessao("SIGNED_IN", "u1", { usuarioCarregado: null, loadingState: "error" }), "carregar");
  });

  it("SIGNED_IN repetido (foco na aba) do mesmo usuário com carga pronta/em curso: nada", () => {
    assert.equal(decidirAcaoSessao("SIGNED_IN", "u1", { usuarioCarregado: "u1", loadingState: "ready" }), "nada");
    assert.equal(decidirAcaoSessao("SIGNED_IN", "u1", { usuarioCarregado: "u1", loadingState: "loading" }), "nada");
  });

  it("carga anterior falhou: SIGNED_IN do mesmo usuário tenta de novo", () => {
    assert.equal(decidirAcaoSessao("SIGNED_IN", "u1", { usuarioCarregado: "u1", loadingState: "error" }), "carregar");
  });

  it("outro usuário entrou na mesma aba: recarrega", () => {
    assert.equal(decidirAcaoSessao("SIGNED_IN", "u2", { usuarioCarregado: "u1", loadingState: "ready" }), "carregar");
  });

  it("SIGNED_OUT limpa; TOKEN_REFRESHED não recarrega nada", () => {
    assert.equal(decidirAcaoSessao("SIGNED_OUT", null, { usuarioCarregado: "u1", loadingState: "ready" }), "limpar");
    assert.equal(decidirAcaoSessao("TOKEN_REFRESHED", "u1", { usuarioCarregado: "u1", loadingState: "ready" }), "nada");
  });
});
