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
 * offsets. Depois a leitura segue SEQUENCIAL a partir do ponto exato onde parou:
 *  - página curta antes do total (ex.: `max-rows` do PostgREST < `pageSize`): o
 *    resto das páginas paralelas é descartado e a leitura continua do offset real;
 *  - tabela cresceu depois da contagem (sync gravando): continua até uma página curta.
 * Se ainda assim vierem menos linhas que o total contado, LANÇA erro — nunca devolve
 * carga truncada em silêncio. Sem contagem (`count` nulo), vale o critério antigo:
 * para na 1ª página curta.
 *
 * `desempate`: 2ª coluna de ordenação quando `orderBy` não é única (ex.: data). Sem ela
 * o Postgres não garante a ordem entre empates, e uma linha pode repetir numa página e
 * sumir de outra.
 *
 * `chave`: coluna única usada pra deduplicar (linha repetida entre páginas quando a
 * tabela muda durante a leitura). Padrão: `desempate` ?? `orderBy` — os chamadores
 * ordenam sempre por PK/coluna única. Repetição gera `console.warn` e fica só a 1ª.
 */
export async function selectAll<T>(
  sb: SupabaseClient,
  tabela: string,
  opts: { orderBy?: string; desempate?: string; chave?: string; pageSize?: number; concorrencia?: number } = {},
): Promise<T[]> {
  const pageSize = opts.pageSize ?? 1000;
  const orderBy = opts.orderBy ?? "id";
  const chave = opts.chave ?? opts.desempate ?? orderBy;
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
  const total = primeira.total;
  const paginas: T[][] = [primeira.linhas];
  let lidas = primeira.linhas.length;
  let from = lidas;
  let ultima = primeira.linhas;

  if (ultima.length === pageSize && total !== null) {
    const offsets: number[] = [];
    for (let f = pageSize; f < total; f += pageSize) offsets.push(f);
    const resto = await mapComLimite(
      offsets,
      opts.concorrencia ?? CONCORRENCIA_SELECT_ALL,
      async (f) => (await pagina(f)).linhas,
    );
    // Só aproveita o prefixo contíguo: depois de uma página curta, os offsets
    // seguintes não emendam com o que foi lido (buraco) — a cauda relê dali.
    for (let i = 0; i < resto.length; i++) {
      paginas.push(resto[i]);
      lidas += resto[i].length;
      from = offsets[i] + resto[i].length;
      ultima = resto[i];
      if (resto[i].length < pageSize) break;
    }
  }

  const falta = () => total !== null && lidas < total;
  while (ultima.length === pageSize || (ultima.length > 0 && falta())) {
    ultima = (await pagina(from)).linhas;
    paginas.push(ultima);
    lidas += ultima.length;
    from += ultima.length;
  }

  const all: T[] = [];
  const vistas = new Set<unknown>();
  let repetidas = 0;
  for (const linhas of paginas) {
    for (const linha of linhas) {
      const k = (linha as Record<string, unknown>)[chave];
      if (vistas.has(k)) {
        repetidas++;
        continue;
      }
      vistas.add(k);
      all.push(linha);
    }
  }
  if (repetidas > 0) {
    console.warn(`[selectAll] ${tabela}: ${repetidas} linha(s) repetida(s) por "${chave}" descartada(s) (tabela mudou durante a leitura).`);
  }
  if (total !== null && all.length < total) {
    throw new Error(
      `Carga incompleta de ${tabela}: ${all.length} de ${total} linhas lidas (a tabela mudou durante a leitura). Tente de novo.`,
    );
  }
  return all;
}

/** Re-export: implementação pura em `@/lib/data/mappers/datas` (reuso no cérebro). */
export { parseDate } from "@/lib/data/mappers/datas";
