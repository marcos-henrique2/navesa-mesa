import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  MENU_PRINCIPAL,
  LINKS_CONFIGURACOES,
  DICA_CHAT_LAN,
  ROTA_CHAT_IA,
  ROTA_CHAT_LAN,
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
      ["Visão geral", "Estoque", "Relatórios", "Vendas", "Repasses", "Leads"],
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
    assert.equal(grupoAtivo(grupo("repasses"), "/mesa/14/publicar"), true);
    assert.deepEqual(grupo("repasses").filhos.map((f) => f.href), ["/repasses", "/mesa", "/conferencia-auto-avaliar"]);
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

  it("Chat IA da LAN substitui o /chat: link interno /chat-ia (mesma aba), com a dica da rede", () => {
    for (const chatHabilitado of [true, false]) {
      const itens = menuSecundario(chatHabilitado, true);
      assert.deepEqual(itens.map((l) => l.href), [ROTA_CHAT_IA, "/configuracoes"]);
      const chat = itens[0];
      assert.equal(ROTA_CHAT_IA, "/chat-ia");
      assert.equal(chat.label, "Chat IA");
      assert.equal(chat.externo, undefined, "não abre nova aba");
      assert.equal(chat.dica, DICA_CHAT_LAN);
      assert.equal(DICA_CHAT_LAN, "Disponível na rede da Navesa");
      assert.equal(linkAtivo(chat, "/chat-ia"), true);
      assert.equal(linkAtivo(chat, "/chat"), false);
      assert.equal(linkAtivo(chat, ROTA_CHAT_LAN), false);
    }
    // a rota de nova aba continua existindo como fallback do painel do /chat-ia
    assert.equal(ROTA_CHAT_LAN, "/api/cerebro/sso");
  });
});

describe("atalhos do Ctrl+K", () => {
  it("lista todas as rotas (inclusive as que saíram da barra lateral), sem /historico", () => {
    const rotas = atalhosPalette(true).map((a) => a.rota).sort();
    assert.deepEqual(
      rotas,
      [
        "/", "/analise", "/chat", "/configuracoes", "/conferencia-auto-avaliar", "/insights", "/leads",
        "/lojas", "/mesa", "/relatorios", "/repasses", "/upload", "/veiculos", "/vendas", "/vendas-usados-matriz",
      ].sort(),
    );
    assert.equal(rotas.includes("/historico"), false);
    assert.equal(new Set(rotas).size, rotas.length, "sem duplicata");
  });

  it("sem cérebro, Chat IA some do Ctrl+K", () => {
    assert.equal(atalhosPalette(false).some((a) => a.rota === "/chat"), false);
  });

  it("com o cérebro na LAN, Ctrl+K leva ao /chat-ia na mesma aba (sem /chat duplicado)", () => {
    const a = atalhosPalette(true, true);
    assert.deepEqual(a.filter((x) => x.label === "Chat IA"), [{ rota: ROTA_CHAT_IA, label: "Chat IA", icone: "chat" }]);
    assert.equal(a.some((x) => x.rota === "/chat"), false);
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
