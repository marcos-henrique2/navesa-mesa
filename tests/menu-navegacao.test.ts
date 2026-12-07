import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  MENU_PRINCIPAL,
  LINKS_CONFIGURACOES,
  atalhosPalette,
  grupoAtivo,
  linkAtivo,
  menuSecundario,
  type GrupoMenu,
} from "@/lib/navigation/menu";

const grupo = (id: string) => MENU_PRINCIPAL.find((i): i is GrupoMenu => i.tipo === "grupo" && i.id === id)!;

describe("menu lateral enxuto", () => {
  it("ordem e rótulos do menu principal", () => {
    assert.deepEqual(
      MENU_PRINCIPAL.map((i) => i.label),
      ["Visão geral", "Estoque", "Vendas", "Repasses", "Leads"],
    );
    assert.deepEqual(grupo("vendas").filhos.map((f) => f.href), ["/vendas-usados-matriz", "/vendas"]);
  });

  it("/vendas não acende em /vendas-usados-matriz (e vice-versa)", () => {
    const [matriz, todas] = grupo("vendas").filhos;
    assert.equal(linkAtivo(todas, "/vendas-usados-matriz"), false);
    assert.equal(linkAtivo(matriz, "/vendas"), false);
    assert.equal(linkAtivo(todas, "/vendas/9BFZH55L0P8000001"), true);
    assert.equal(linkAtivo(matriz, "/vendas-usados-matriz"), true);
  });

  it("grupo fica ativo (e abre por padrão) quando um filho está ativo", () => {
    assert.equal(grupoAtivo(grupo("repasses"), "/repasses/anuncio"), true);
    assert.equal(grupoAtivo(grupo("repasses"), "/conferencia-auto-avaliar"), true);
    assert.equal(grupoAtivo(grupo("repasses"), "/veiculos"), false);
  });

  it("Visão geral só acende em /", () => {
    const visao = MENU_PRINCIPAL[0];
    assert.ok(visao.tipo === "link");
    assert.equal(linkAtivo(visao, "/"), true);
    assert.equal(linkAtivo(visao, "/veiculos"), false);
  });

  it("Chat IA só com o cérebro ligado; Configurações acende nas páginas que moraram nela", () => {
    assert.deepEqual(menuSecundario(false).map((l) => l.href), ["/configuracoes"]);
    assert.deepEqual(menuSecundario(true).map((l) => l.href), ["/chat", "/configuracoes"]);
    const config = menuSecundario(false)[0];
    for (const p of ["/configuracoes", "/upload", "/lojas", "/insights", "/analise"]) assert.equal(linkAtivo(config, p), true, p);
    assert.equal(linkAtivo(config, "/veiculos"), false);
  });
});

describe("atalhos do Ctrl+K", () => {
  it("lista todas as rotas (inclusive as que saíram da barra lateral), sem /historico", () => {
    const rotas = atalhosPalette(true).map((a) => a.rota).sort();
    assert.deepEqual(
      rotas,
      [
        "/", "/analise", "/chat", "/configuracoes", "/conferencia-auto-avaliar", "/insights", "/leads",
        "/lojas", "/repasses", "/upload", "/veiculos", "/vendas", "/vendas-usados-matriz",
      ].sort(),
    );
    assert.equal(rotas.includes("/historico"), false);
    assert.equal(new Set(rotas).size, rotas.length, "sem duplicata");
  });

  it("sem cérebro, Chat IA some do Ctrl+K", () => {
    assert.equal(atalhosPalette(false).some((a) => a.rota === "/chat"), false);
  });

  it("filho leva o nome do grupo no rótulo (busca por 'vendas' acha os dois)", () => {
    const labels = atalhosPalette(false).map((a) => a.label);
    assert.ok(labels.includes("Vendas · Painel Matriz"));
    assert.ok(labels.includes("Vendas · Todas as lojas"));
    assert.ok(labels.includes("Repasses"));
  });

  it("Configurações lista Importação manual, Lojas, Insights e Análise", () => {
    assert.deepEqual(LINKS_CONFIGURACOES.map((l) => l.href), ["/upload", "/lojas", "/insights", "/analise"]);
  });
});
