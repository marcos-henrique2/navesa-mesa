import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import type { User } from "@supabase/supabase-js";
import { exigirPapelCom, type AcessoPapel } from "@/lib/auth/exigir-papel";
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

/** Exemplos para os segmentos dinâmicos de src/app (segmento novo sem exemplo = teste falha). */
const EXEMPLO_PARAM: Record<string, string> = {
  "[id]": "123",
  "[rodada]": "7",
  "[chassi]": "9BWZZZ377VT004251",
};

/** Todas as rotas de página do app, geradas de src/app/**\/page.tsx (fora route groups e api). */
function listarPaginas(dir = "src/app", rota = ""): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isFile() && e.name === "page.tsx") out.push(rota === "" ? "/" : rota);
    if (!e.isDirectory() || e.name === "api" || e.name.startsWith("_") || e.name.startsWith("@")) continue;
    let seg = e.name;
    if (seg.startsWith("(") && seg.endsWith(")")) seg = "";
    else if (seg.startsWith("[")) {
      const ex = EXEMPLO_PARAM[seg];
      if (ex === undefined) throw new Error(`segmento dinâmico sem exemplo em EXEMPLO_PARAM: ${dir}/${seg}`);
      seg = ex;
    }
    out.push(...listarPaginas(`${dir}/${e.name}`, seg === "" ? rota : `${rota}/${seg}`));
  }
  return out.sort();
}

const TODAS_AS_PAGINAS = listarPaginas();
/** Abertas sem papel (login) ou tela de aviso (sem-acesso): testadas à parte. */
const PAGINAS_ESPECIAIS = ["/login", "/sem-acesso"];
const PAGINAS_VENDEDOR = ["/", "/veiculos", "/veiculos/9BWZZZ377VT004251", "/vendas", "/vendas/9BWZZZ377VT004251"];
/** Tudo o que não é do vendedor nem especial é só admin (página nova nasce fechada). */
const PAGINAS_ADMIN_ONLY = TODAS_AS_PAGINAS.filter(
  (r) => !PAGINAS_VENDEDOR.includes(r) && !PAGINAS_ESPECIAIS.includes(r),
);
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

describe("inventário de páginas (src/app)", () => {
  it("as listas batem com o que existe em src/app", () => {
    for (const r of [...PAGINAS_VENDEDOR, ...PAGINAS_ESPECIAIS]) assert.ok(TODAS_AS_PAGINAS.includes(r), `não existe: ${r}`);
    for (const r of ["/relatorios", "/relatorios/123", "/mesa/7/conferencia", "/repasses/123/interessados"]) {
      assert.ok(PAGINAS_ADMIN_ONLY.includes(r), `faltou no admin-only: ${r}`);
    }
    assert.equal(TODAS_AS_PAGINAS.includes("/configuracoes/usuarios"), false);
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

  it("vendedor: só Visão geral, Estoque e Minhas vendas (Vendas cai na alternativa)", () => {
    const m = menuPrincipal("vendedor");
    assert.deepEqual(
      m.map((i) => [i.tipo, i.label, i.tipo === "link" ? i.href : null]),
      [
        ["link", "Visão geral", "/"],
        ["link", "Estoque", "/veiculos"],
        ["link", "Minhas vendas", "/vendas"],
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

// ─── Matcher do proxy (src/proxy.ts) ────────────────────────────────────────
// O matcher tem de ser literal no proxy.ts (o Next analisa no build); o teste lê o arquivo.
function matcherDoProxy(): RegExp {
  const fonte = readFileSync("src/proxy.ts", "utf8");
  const m = fonte.match(/matcher:\s*\[\s*"((?:[^"\\]|\\.)*)"/);
  assert.ok(m, "matcher literal não encontrado em src/proxy.ts");
  return new RegExp(`^${JSON.parse(`"${m[1]}"`)}$`);
}

describe("matcher do proxy", () => {
  const passaPeloProxy = (p: string) => matcherDoProxy().test(p);

  it("caminho com extensão em rota dinâmica passa pelo proxy (e é bloqueado ao vendedor)", () => {
    for (const p of ["/leads/1.json", "/mesa/7.png", "/repasses/x.pdf", "/configuracoes.txt", "/veiculos/a.css"]) {
      assert.ok(passaPeloProxy(p), p);
    }
    assert.deepEqual(decidirRota("/leads/1.json", "vendedor"), { tipo: "redirecionar", destino: "/" });
    assert.deepEqual(decidirRota("/mesa/7.png", "vendedor"), { tipo: "redirecionar", destino: "/" });
    assert.deepEqual(decidirRota("/mesa/7.png", null), { tipo: "redirecionar", destino: ROTA_SEM_ACESSO });
  });

  it("páginas e APIs passam pelo proxy", () => {
    for (const p of ["/", "/login", "/veiculos", "/mesa", "/api/chat", "/api/cerebro/sso", "/monitoringx"]) {
      assert.ok(passaPeloProxy(p), p);
    }
  });

  it("o túnel do Sentry (/monitoring) fica fora do proxy, só ele", () => {
    for (const p of ["/monitoring", "/monitoring/", "/monitoring/x"]) assert.ok(!passaPeloProxy(p), p);
  });

  it("só _next/static, _next/image, favicon e os arquivos reais de public/ ficam de fora", () => {
    for (const p of ["/_next/static/chunks/a.js", "/_next/image", "/favicon.ico"]) assert.ok(!passaPeloProxy(p), p);
    const publicos = readdirSync("public");
    assert.ok(publicos.length > 0);
    for (const f of publicos) assert.ok(!passaPeloProxy(`/${f}`), `public/${f} deveria ficar fora do proxy`);
    // Mesmo nome em outra pasta NÃO é arquivo de public/.
    assert.ok(passaPeloProxy("/leads/logo-navesa.png"));
    assert.ok(passaPeloProxy("/favicon.ico.json"));
  });
});

// ─── exigirPapel (núcleo puro com acesso falso) ─────────────────────────────
const USER = { id: "u1", email: "a@b.c" } as User;
const acesso = (user: User | null, rpc: { data: unknown; error: unknown }): AcessoPapel & { rpcChamadas: number } => {
  const a = {
    rpcChamadas: 0,
    usuario: async () => user,
    papelNoBanco: async () => {
      a.rpcChamadas++;
      return rpc;
    },
  };
  return a;
};

describe("exigirPapel", () => {
  it("sem usuário → 401, sem consultar o papel", async () => {
    const a = acesso(null, { data: "admin", error: null });
    assert.deepEqual(await exigirPapelCom(a, ["admin"]), { ok: false, status: 401, mensagem: "Não autenticado" });
    assert.equal(a.rpcChamadas, 0);
  });

  it("erro na RPC (ex.: 058 não aplicada) → 403, mesmo com data", async () => {
    const r = await exigirPapelCom(acesso(USER, { data: "admin", error: { message: "function auth_papel does not exist" } }), ["admin"]);
    assert.deepEqual(r, { ok: false, status: 403, mensagem: "Sem permissão" });
  });

  it("papel nulo (sem perfil ou inativo) → 403", async () => {
    const r = await exigirPapelCom(acesso(USER, { data: null, error: null }), ["admin"]);
    assert.deepEqual(r, { ok: false, status: 403, mensagem: "Sem permissão" });
  });

  it("papel desconhecido → 403", async () => {
    const r = await exigirPapelCom(acesso(USER, { data: "gerente", error: null }), ["admin"]);
    assert.equal(r.ok, false);
  });

  it("vendedor em exigirPapel(\"admin\") → 403", async () => {
    const r = await exigirPapelCom(acesso(USER, { data: "vendedor", error: null }), ["admin"]);
    assert.deepEqual(r, { ok: false, status: 403, mensagem: "Sem permissão" });
  });

  it("admin → ok com o usuário e o papel", async () => {
    const r = await exigirPapelCom(acesso(USER, { data: "admin", error: null }), ["admin"]);
    assert.deepEqual(r, { ok: true, user: USER, papel: "admin" });
  });

  it("vendedor passa quando a lista o inclui", async () => {
    const r = await exigirPapelCom(acesso(USER, { data: "vendedor", error: null }), ["admin", "vendedor"]);
    assert.equal(r.ok && r.papel, "vendedor");
  });
});
