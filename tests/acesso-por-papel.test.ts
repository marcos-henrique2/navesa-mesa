import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ROTA_SEM_ACESSO,
  decidirRota,
  ehRotaPublica,
  lerPapel,
  podeEditar,
  rotaPermitida,
} from "@/lib/auth/rotas";
import {
  LINKS_CONFIGURACOES,
  MENU_PRINCIPAL,
  atalhosPalette,
  menuPrincipal,
  menuSecundario,
  type ItemMenu,
} from "@/lib/navigation/menu";

/** Todas as rotas de página do app (src/app/**\/page.tsx), com params de exemplo. */
const PAGINAS_ADMIN_ONLY = [
  "/analise",
  "/chat",
  "/chat-ia",
  "/conferencia-auto-avaliar",
  "/configuracoes",
  "/configuracoes/usuarios",
  "/insights",
  "/leads",
  "/leads/123",
  "/lojas",
  "/mesa",
  "/mesa/7",
  "/mesa/7/conferencia",
  "/mesa/7/publicar",
  "/mesa/7/upload",
  "/precificar",
  "/repasses",
  "/repasses/10/interessados",
  "/repasses/anuncio",
  "/repasses/importar",
  "/upload",
  "/vendas-usados-matriz",
];
const PAGINAS_VENDEDOR = ["/", "/veiculos", "/veiculos/9BWZZZ377VT004251", "/vendas", "/vendas/9BWZZZ377VT004251"];
const APIS = ["/api/chat", "/api/cerebro/sso", "/api/cerebro/sso-embed"];

describe("lerPapel", () => {
  it("lê app_metadata.papel válido", () => {
    assert.equal(lerPapel({ provider: "email", papel: "admin" }), "admin");
    assert.equal(lerPapel({ papel: "vendedor" }), "vendedor");
  });
  it("lê o texto do rpc auth_papel", () => {
    assert.equal(lerPapel("admin"), "admin");
    assert.equal(lerPapel("vendedor"), "vendedor");
  });
  it("falha fechada: sem chave, papel desconhecido ou tipo errado vira null", () => {
    assert.equal(lerPapel({ provider: "email" }), null);
    assert.equal(lerPapel({ papel: "gerente" }), null);
    assert.equal(lerPapel({ papel: "ADMIN" }), null);
    assert.equal(lerPapel({ papel: 1 }), null);
    assert.equal(lerPapel(null), null);
    assert.equal(lerPapel(undefined), null);
    assert.equal(lerPapel(""), null);
  });
});

describe("allowlist de rotas por papel", () => {
  it("admin passa em tudo (comportamento de antes)", () => {
    for (const r of [...PAGINAS_ADMIN_ONLY, ...PAGINAS_VENDEDOR, ...APIS]) {
      assert.deepEqual(decidirRota(r, "admin"), { tipo: "liberar" }, r);
    }
  });

  it("vendedor abre só Visão geral, Estoque e Vendas (+ detalhes)", () => {
    for (const r of PAGINAS_VENDEDOR) assert.deepEqual(decidirRota(r, "vendedor"), { tipo: "liberar" }, r);
  });

  it("vendedor em página de admin volta para /", () => {
    for (const r of PAGINAS_ADMIN_ONLY) {
      assert.deepEqual(decidirRota(r, "vendedor"), { tipo: "redirecionar", destino: "/" }, r);
    }
  });

  it("vendedor em /api/* recebe 403 (inclusive chat e cérebro)", () => {
    for (const r of APIS) assert.deepEqual(decidirRota(r, "vendedor"), { tipo: "proibir" }, r);
  });

  it("/vendas não libera /vendas-usados-matriz nem caminhos mais fundos", () => {
    assert.equal(rotaPermitida("/vendas-usados-matriz", "vendedor"), false);
    assert.equal(rotaPermitida("/vendasx", "vendedor"), false);
    assert.equal(rotaPermitida("/veiculos/abc/editar", "vendedor"), false);
    assert.equal(rotaPermitida("/vendas/abc/", "vendedor"), true);
  });

  it("rota nova nasce bloqueada para o vendedor", () => {
    assert.deepEqual(decidirRota("/relatorio-novo", "vendedor"), { tipo: "redirecionar", destino: "/" });
    assert.deepEqual(decidirRota("/api/nova", "vendedor"), { tipo: "proibir" });
  });

  it("sem papel (sem perfil ou inativo): página → /sem-acesso, API → 403", () => {
    for (const r of [...PAGINAS_VENDEDOR, ...PAGINAS_ADMIN_ONLY]) {
      assert.deepEqual(decidirRota(r, null), { tipo: "redirecionar", destino: ROTA_SEM_ACESSO }, r);
    }
    for (const r of APIS) assert.deepEqual(decidirRota(r, null), { tipo: "proibir" }, r);
  });

  it("/sem-acesso: liberada sem papel; quem tem papel volta para /", () => {
    assert.deepEqual(decidirRota(ROTA_SEM_ACESSO, null), { tipo: "liberar" });
    assert.deepEqual(decidirRota(ROTA_SEM_ACESSO, "vendedor"), { tipo: "redirecionar", destino: "/" });
    assert.deepEqual(decidirRota(ROTA_SEM_ACESSO, "admin"), { tipo: "redirecionar", destino: "/" });
  });

  it("túnel do Sentry e internos do Next ficam livres para qualquer logado", () => {
    for (const papel of [null, "vendedor", "admin"] as const) {
      assert.deepEqual(decidirRota("/monitoring", papel), { tipo: "liberar" });
      assert.deepEqual(decidirRota("/_next/data/x.json", papel), { tipo: "liberar" });
      assert.deepEqual(decidirRota("/__nextjs_original-stack-frame", papel), { tipo: "liberar" });
    }
    assert.equal(decidirRota("/monitoringx", "vendedor").tipo, "redirecionar");
  });

  it("rotas públicas não dependem de papel", () => {
    assert.equal(ehRotaPublica("/login"), true);
    assert.equal(ehRotaPublica("/api/auth/callback"), true);
    assert.equal(ehRotaPublica("/sem-acesso"), false);
    assert.equal(ehRotaPublica("/api/chat"), false);
  });
});

describe("podeEditar (controles de gravação na tela)", () => {
  it("só admin grava; vendedor e sem papel são somente leitura", () => {
    assert.equal(podeEditar("admin"), true);
    assert.equal(podeEditar("vendedor"), false);
    assert.equal(podeEditar(null), false);
  });
});

const hrefs = (itens: ItemMenu[]) =>
  itens.flatMap((i) => (i.tipo === "link" ? [i.href] : i.filhos.map((f) => f.href)));

describe("menu por papel", () => {
  it("admin: menu principal idêntico ao de antes", () => {
    assert.equal(menuPrincipal("admin"), MENU_PRINCIPAL);
    assert.deepEqual(
      menuSecundario(true, true, "admin").map((l) => l.href),
      menuSecundario(true, true).map((l) => l.href),
    );
    assert.deepEqual(atalhosPalette(true, false, "admin"), atalhosPalette(true, false));
  });

  it("vendedor: só Visão geral, Estoque e Vendas (grupo vira link direto)", () => {
    const m = menuPrincipal("vendedor");
    assert.deepEqual(
      m.map((i) => [i.tipo, i.label, i.tipo === "link" ? i.href : null]),
      [
        ["link", "Visão geral", "/"],
        ["link", "Estoque", "/veiculos"],
        ["link", "Vendas", "/vendas"],
      ],
    );
    const vendas = m[2];
    assert.equal(vendas.tipo === "link" && vendas.icone, "vendas");
  });

  it("vendedor: sem Chat IA nem Configurações, mesmo com o chat ligado", () => {
    assert.deepEqual(menuSecundario(true, true, "vendedor"), []);
    assert.deepEqual(menuSecundario(true, false, "vendedor"), []);
  });

  it("vendedor: Ctrl+K só com as rotas liberadas", () => {
    const rotas = atalhosPalette(true, true, "vendedor").map((a) => a.rota);
    assert.deepEqual(rotas, ["/", "/veiculos", "/vendas"]);
    for (const l of LINKS_CONFIGURACOES) assert.ok(!rotas.includes(l.href));
  });

  it("todo item do menu do vendedor passa na allowlist do proxy (uma fonte só)", () => {
    for (const h of hrefs(menuPrincipal("vendedor"))) assert.ok(rotaPermitida(h, "vendedor"), h);
  });

  it("sem papel: menu vazio", () => {
    assert.deepEqual(menuPrincipal(null), []);
    assert.deepEqual(menuSecundario(true, true, null), []);
    assert.deepEqual(atalhosPalette(true, true, null), []);
  });
});
