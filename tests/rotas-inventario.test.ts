/**
 * DataGate só nas rotas que leem o inventário. Este teste percorre o grafo de
 * imports (runtime, sem `import type`) de cada `src/app/**\/page.tsx` e confere que
 * `rotaUsaInventario` libera APENAS rotas que não alcançam o store. Se alguém
 * passar a usar o store numa rota liberada, o teste quebra (a tela renderizaria
 * antes da carga e mostraria número errado).
 *
 * Cada rota parte da page.tsx E dos `layout.tsx`/`template.tsx` dos segmentos acima
 * dela (eles renderizam dentro do DataGate). Exceção: o `src/app/layout.tsx` raiz,
 * que monta o `InventoryProvider` e o AppShell (fora/acima do DataGate).
 *
 * `AppShell` e `CommandPalette` ficam fora do percurso: as pages importam só o
 * `PageHeader` do AppShell, e a palette vive fora do DataGate. `lojas-cadastro` também:
 * lê só o cadastro de lojas, que vale antes da carga.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { rotaUsaInventario } from "@/lib/store/rotas-inventario";

const SRC = join(process.cwd(), "src");
const APP = join(SRC, "app");
const ALVO = /[\\/]lib[\\/]store[\\/](inventory|inventoryStore)\.tsx?$/;
const IGNORAR = /[\\/]components[\\/](AppShell|CommandPalette)\.tsx$/;
/**
 * `lojas-cadastro.ts` lê SÓ o cadastro de lojas do store (válido antes da carga: localStorage
 * + semente, e reativo quando a carga termina). Por isso não conta como "ler o inventário".
 */
const IGNORAR_LEITURA_SEGURA = /[\\/]lib[\\/]store[\\/]lojas-cadastro\.ts$/;
const IMPORT = /(?:import|export)\s+(type\s+)?(?:[^'"]*?from\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;

function resolver(de: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = join(SRC, spec.slice(2));
  else if (spec.startsWith(".")) base = resolve(dirname(de), spec);
  else return null;
  if (existsSync(base) && statSync(base).isFile()) return base;
  for (const ext of [".ts", ".tsx", "/index.ts", "/index.tsx"]) if (existsSync(base + ext)) return base + ext;
  return null;
}

function dependencias(arquivo: string): string[] {
  const out: string[] = [];
  for (const m of readFileSync(arquivo, "utf8").matchAll(IMPORT)) {
    if (m[1]) continue; // import type / export type: some no runtime
    const r = resolver(arquivo, m[2] ?? m[3]);
    if (r && !IGNORAR.test(r) && !IGNORAR_LEITURA_SEGURA.test(r)) out.push(r);
  }
  return out;
}

const LAYOUT_RAIZ = join(APP, "layout.tsx");

/** page.tsx + layout.tsx/template.tsx de cada segmento entre a page e src/app. */
function entradasDaRota(page: string): string[] {
  const out = [page];
  for (let dir = dirname(page); ; dir = dirname(dir)) {
    for (const nome of ["layout.tsx", "template.tsx"]) {
      const f = join(dir, nome);
      if (f !== LAYOUT_RAIZ && existsSync(f)) out.push(f);
    }
    if (dir === APP || relative(APP, dir).startsWith("..")) break;
  }
  return out;
}

function alcancaStore(inicio: string[]): boolean {
  const vistos = new Set<string>();
  const pilha = [...inicio];
  while (pilha.length) {
    const f = pilha.pop()!;
    if (vistos.has(f)) continue;
    vistos.add(f);
    if (ALVO.test(f)) return true;
    pilha.push(...dependencias(f));
  }
  return false;
}

function pages(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? pages(join(dir, e.name)) : e.name === "page.tsx" ? [join(dir, e.name)] : [],
  );
}

/**
 * src/app/leads/[id]/page.tsx → /leads/x (segmento dinâmico vira valor de exemplo).
 * Grupos de rota `(nome)` não aparecem na URL: saem do caminho.
 */
function rotaDe(page: string): string {
  const rel = relative(APP, dirname(page))
    .split(/[\\/]/)
    .filter((s) => s && !/^\(.*\)$/.test(s));
  return "/" + rel.map((s) => (s.startsWith("[") ? "x" : s)).join("/");
}

describe("rotaUsaInventario × grafo de imports", () => {
  const todas = pages(APP);

  it("acha as pages", () => assert.ok(todas.length > 20));

  it("rotaDe ignora grupos de rota e troca segmento dinâmico", () => {
    assert.equal(rotaDe(join(APP, "(painel)", "vendas", "page.tsx")), "/vendas");
    assert.equal(rotaDe(join(APP, "leads", "[id]", "page.tsx")), "/leads/x");
    assert.equal(rotaDe(join(APP, "page.tsx")), "/");
  });

  it("entradasDaRota inclui layout/template dos segmentos, menos o layout raiz", () => {
    const entradas = entradasDaRota(join(APP, "mesa", "page.tsx"));
    assert.ok(entradas.includes(join(APP, "mesa", "page.tsx")));
    assert.ok(!entradas.includes(LAYOUT_RAIZ));
  });

  for (const page of todas) {
    const rota = rotaDe(page);
    it(`${rota}: liberada só se não importa o store`, () => {
      if (!rotaUsaInventario(rota)) assert.equal(alcancaStore(entradasDaRota(page)), false, `${rota} está liberada mas importa o store`);
    });
  }

  it("rotas que leem o store continuam esperando a carga", () => {
    for (const r of ["/", "/veiculos", "/veiculos/ABC", "/vendas", "/repasses", "/leads/123", "/chat", "/relatorios", "/relatorios/9"]) {
      assert.equal(rotaUsaInventario(r), true, r);
    }
  });

  it("rotas livres não esperam (inclui barra final)", () => {
    for (const r of ["/leads", "/leads/", "/mesa", "/mesa/12/upload", "/repasses/7/interessados", "/vendas-usados-matriz", "/login"]) {
      assert.equal(rotaUsaInventario(r), false, r);
    }
  });

  it("rota desconhecida espera por padrão (seguro)", () => {
    assert.equal(rotaUsaInventario("/rota-nova"), true);
  });
});
