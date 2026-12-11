/**
 * ORDENAR COMO NO EXCEL (PURO) — grade dos relatórios salvos.
 *
 *   1º clique no cabeçalho = crescente · 2º = decrescente · 3º = volta à ordem padrão.
 *   Número/moeda/km/dias/ano comparam como número; texto em pt-BR (sem caixa/acento, "2" < "10");
 *   data como data. Vazio SEMPRE no fim (nas duas direções). Ordenação estável: empate mantém
 *   a ordem padrão.
 *
 * A ordem fica guardada por relatório no navegador (localStorage).
 */

export type DirecaoOrdem = "asc" | "desc";
/** `coluna`: "col:<key>" (estoque), "pre:<id>" (preenchível) ou "ultima" (Última alteração). */
export type Ordenacao = { coluna: string; dir: DirecaoOrdem } | null;
export type TipoOrdem = "numero" | "texto" | "data";
export type ValorOrdem = string | number | Date | null | undefined;

/** Ciclo do clique: outra coluna → crescente; mesma: asc → desc → padrão. */
export function proximaOrdenacao(atual: Ordenacao, coluna: string): Ordenacao {
  if (!atual || atual.coluna !== coluna) return { coluna, dir: "asc" };
  if (atual.dir === "asc") return { coluna, dir: "desc" };
  return null;
}

export function ariaSort(o: Ordenacao, coluna: string): "ascending" | "descending" | "none" {
  if (!o || o.coluna !== coluna) return "none";
  return o.dir === "asc" ? "ascending" : "descending";
}

const COLLATOR = new Intl.Collator("pt-BR", { sensitivity: "base", numeric: true });

function normalizar(v: ValorOrdem, tipo: TipoOrdem): number | string | null {
  if (v == null) return null;
  if (tipo === "texto") {
    const s = String(v).trim();
    return s === "" || s === "—" ? null : s;
  }
  if (tipo === "data") {
    const t = v instanceof Date ? v.getTime() : typeof v === "number" ? v : Date.parse(String(v));
    return Number.isFinite(t) ? t : null;
  }
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") {
    if (v.trim() === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Comparador com vazios no fim nas duas direções. */
export function compararValores(a: ValorOrdem, b: ValorOrdem, tipo: TipoOrdem, dir: DirecaoOrdem): number {
  const x = normalizar(a, tipo);
  const y = normalizar(b, tipo);
  if (x == null && y == null) return 0;
  if (x == null) return 1;
  if (y == null) return -1;
  const c = typeof x === "string" && typeof y === "string" ? COLLATOR.compare(x, y) : (x as number) - (y as number);
  return dir === "asc" ? c : -c;
}

/** Ordena (estável) sem mexer no array de entrada. */
export function ordenarPor<T>(itens: readonly T[], valor: (x: T) => ValorOrdem, tipo: TipoOrdem, dir: DirecaoOrdem): T[] {
  return itens
    .map((x, i) => ({ x, i, v: valor(x) }))
    .sort((a, b) => compararValores(a.v, b.v, tipo, dir) || a.i - b.i)
    .map((e) => e.x);
}

/** Tipo de ordenação a partir do formato da coluna (catálogo ou preenchível). */
export function tipoPorFormato(formato: string): TipoOrdem {
  return formato === "texto" ? "texto" : formato === "data" ? "data" : "numero";
}

// ─── Persistência (localStorage) ─────────────────────────────────────────────

export const chaveOrdenacao = (relatorioId: string) => `navesa-mesa:relatorio:${relatorioId}:ordenacao`;

export function lerOrdenacao(raw: string | null): Ordenacao {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as unknown;
    if (!o || typeof o !== "object") return null;
    const { coluna, dir } = o as Record<string, unknown>;
    if (typeof coluna !== "string" || !/^(col:|pre:|ultima$)/.test(coluna)) return null;
    if (dir !== "asc" && dir !== "desc") return null;
    return { coluna, dir };
  } catch {
    return null;
  }
}

export function gravarOrdenacao(o: Ordenacao): string | null {
  return o ? JSON.stringify(o) : null;
}

/**
 * Aplica um ranking congelado (chave → posição) à lista: quem não está no ranking (carro que
 * entrou depois) vai para o fim, na ordem padrão. Ver "Edição não pula linha" na grade.
 */
export function aplicarRanking<T>(itens: readonly T[], chave: (x: T) => string, ranking: ReadonlyMap<string, number> | null): T[] {
  if (!ranking) return [...itens];
  return itens
    .map((x, i) => ({ x, i, r: ranking.get(chave(x)) }))
    .sort((a, b) => (a.r ?? Number.MAX_SAFE_INTEGER) - (b.r ?? Number.MAX_SAFE_INTEGER) || a.i - b.i)
    .map((e) => e.x);
}
