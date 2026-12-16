import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { decidirAcaoSessao, urlLoginAposSaida } from "@/lib/store/sessao-inventario";
import { useInventoryStore } from "@/lib/store/inventoryStore";
import type { VeiculoParsed } from "@/lib/parsers/nbs-xlsx";
import type { VendaParsed } from "@/lib/parsers/nbs-vendas-xlsx";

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

describe("troca de usuário na mesma aba (store)", () => {
  it("SIGNED_IN de B com dados de A carregados: zera tudo ANTES do load()", () => {
    let estadoNoLoad: ReturnType<typeof useInventoryStore.getState> | null = null;
    let cargas = 0;
    useInventoryStore.setState({
      usuario: { id: "A", email: "a@x" },
      usuarioCarregado: "A",
      veiculos: [{ placa: "AAA1234" } as unknown as VeiculoParsed],
      vendas: [{ chassi: "CH-A" } as unknown as VendaParsed],
      vendedores: { "1": { codigo: "1", nome: "Vendedor A" } } as never,
      custosPorPlaca: { AAA1234: {} } as never,
      isHydrated: true,
      loadingState: "ready",
      load: async () => {
        cargas++;
        estadoNoLoad = useInventoryStore.getState();
      },
    });

    useInventoryStore.getState().aoMudarSessao("SIGNED_IN", { id: "B", email: "b@x" });

    assert.equal(cargas, 1);
    const e = estadoNoLoad as ReturnType<typeof useInventoryStore.getState> | null;
    assert.ok(e);
    assert.deepEqual(e.veiculos, []);
    assert.deepEqual(e.vendas, []);
    assert.deepEqual(e.vendedores, {});
    assert.deepEqual(e.custosPorPlaca, {});
    assert.equal(e.isHydrated, false);
    assert.equal(e.loadingState, "loading");
    assert.equal(e.usuarioCarregado, "B");
    assert.equal(e.usuario?.id, "B");
  });

  it("mesmo usuário com carga falha: recarrega sem precisar zerar (nada de outro usuário)", () => {
    let veiculosNoLoad: unknown[] | null = null;
    useInventoryStore.setState({
      usuarioCarregado: "A",
      veiculos: [{ placa: "AAA1234" } as unknown as VeiculoParsed],
      loadingState: "error",
      load: async () => {
        veiculosNoLoad = useInventoryStore.getState().veiculos;
      },
    });
    useInventoryStore.getState().aoMudarSessao("SIGNED_IN", { id: "A", email: "a@x" });
    assert.equal((veiculosNoLoad as unknown[] | null)?.length, 1);
  });
});

describe("urlLoginAposSaida (SIGNED_OUT espontâneo não deixa skeleton eterno)", () => {
  it("manda pro /login preservando rota e query", () => {
    assert.equal(urlLoginAposSaida("/vendas", "?loja=2"), "/login?next=%2Fvendas%3Floja%3D2");
    assert.equal(urlLoginAposSaida("/", ""), "/login?next=%2F");
  });

  it("no /login não redireciona", () => {
    assert.equal(urlLoginAposSaida("/login", "?next=%2Fvendas"), null);
  });

  it("caminho protocol-relative não vira next (sem open redirect)", () => {
    assert.equal(urlLoginAposSaida("//evil.com", ""), "/login");
  });
});
