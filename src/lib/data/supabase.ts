import { createClient } from "@/lib/supabase/client";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Cliente Supabase compartilhado pro browser.
 * createBrowserClient já faz dedup internamente — chamadas múltiplas
 * retornam a mesma instância.
 */
export function getSupabase(): SupabaseClient {
  return createClient();
}

/**
 * Divide uma lista em chunks. Útil pra batch insert/upsert no Supabase
 * (limite default ~1000 por request).
 */
export function chunk<T>(arr: T[], size: number = 500): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/**
 * Roda `fn` sobre `itens` com no máximo `limite` chamadas em voo ao mesmo tempo.
 * O resultado sai NA ORDEM de `itens` (não na ordem em que as promessas terminam).
 */
export async function mapComLimite<I, O>(
  itens: readonly I[],
  limite: number,
  fn: (item: I) => Promise<O>,
): Promise<O[]> {
  const out = new Array<O>(itens.length);
  let proximo = 0;
  const trabalhador = async () => {
    while (proximo < itens.length) {
      const i = proximo++;
      out[i] = await fn(itens[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limite), itens.length) }, trabalhador));
  return out;
}

/** Páginas buscadas ao mesmo tempo por `selectAll` (o browser abre ~6 conexões por host). */
export const CONCORRENCIA_SELECT_ALL = 4;

/**
 * Busca TODAS as linhas de uma tabela paginando (o PostgREST limita ~1000/request).
 * Use pra carregar datasets que podem passar de 1000 linhas (vendas, veículos).
 *
 * A 1ª página já traz a contagem (`count: "exact"`, na mesma requisição); as demais
 * saem em paralelo (até `concorrencia` por vez) e são concatenadas na ordem dos
 * offsets — mesmo resultado do laço sequencial antigo. Se a tabela crescer entre a
 * contagem e as páginas (sync gravando), a cauda segue sequencial até uma página
 * curta, com o mesmo critério de parada de antes.
 *
 * `desempate`: 2ª coluna de ordenação quando `orderBy` não é única (ex.: data). Sem ela
 * o Postgres não garante a ordem entre empates, e uma linha pode repetir numa página e
 * sumir de outra.
 */
export async function selectAll<T>(
  sb: SupabaseClient,
  tabela: string,
  opts: { orderBy?: string; desempate?: string; pageSize?: number; concorrencia?: number } = {},
): Promise<T[]> {
  const pageSize = opts.pageSize ?? 1000;
  const orderBy = opts.orderBy ?? "id";
  const pagina = async (from: number, contar = false): Promise<{ linhas: T[]; total: number | null }> => {
    let q = sb
      .from(tabela)
      .select("*", contar ? { count: "exact" } : undefined)
      .order(orderBy, { ascending: true });
    if (opts.desempate) q = q.order(opts.desempate, { ascending: true });
    const { data, error, count } = await q.range(from, from + pageSize - 1);
    if (error) throw new Error(`Falha ao ler ${tabela}: ${error.message}`);
    return { linhas: (data ?? []) as T[], total: count ?? null };
  };

  const primeira = await pagina(0, true);
  const all: T[] = [...primeira.linhas];
  if (primeira.linhas.length < pageSize) return all;

  const offsets: number[] = [];
  for (let from = pageSize; from < (primeira.total ?? 0); from += pageSize) offsets.push(from);
  const resto = await mapComLimite(
    offsets,
    opts.concorrencia ?? CONCORRENCIA_SELECT_ALL,
    async (from) => (await pagina(from)).linhas,
  );
  for (const linhas of resto) all.push(...linhas);

  let ultima = resto.length > 0 ? resto[resto.length - 1] : primeira.linhas;
  let from = pageSize * (offsets.length + 1);
  while (ultima.length === pageSize) {
    ultima = (await pagina(from)).linhas;
    all.push(...ultima);
    from += pageSize;
  }
  return all;
}

/** Re-export: implementação pura em `@/lib/data/mappers/datas` (reuso no cérebro). */
export { parseDate } from "@/lib/data/mappers/datas";
