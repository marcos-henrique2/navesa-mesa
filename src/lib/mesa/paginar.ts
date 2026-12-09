/**
 * Paginação por `.range()` para leituras da mesa (mesmo padrão de `selectAll`
 * em `@/lib/data/supabase`). O PostgREST corta cada resposta em ~1000 linhas
 * (`max-rows`) mesmo com `.limit(5000)`; sem paginar, rodada grande, histórico
 * de decisões ou conferência chegariam truncados SEM erro.
 *
 * `montar(de, ate)` devolve a query JÁ ORDENADA por chave estável (senão as
 * páginas podem repetir ou pular linhas) com `.range(de, ate)` aplicado.
 */

export const TAMANHO_PAGINA_MESA = 1000;

export type RespostaPagina = PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;

export async function paginar<T>(
  montar: (de: number, ate: number) => RespostaPagina,
  contexto: string,
  tamanho = TAMANHO_PAGINA_MESA,
): Promise<T[]> {
  const out: T[] = [];
  let de = 0;
  for (;;) {
    const { data, error } = await montar(de, de + tamanho - 1);
    if (error) throw new Error(`${contexto}: ${error.message}`);
    const linhas = (data ?? []) as T[];
    // Para só na página VAZIA: se o `max-rows` do servidor for menor que
    // `tamanho`, uma página "curta" não quer dizer que acabou.
    if (linhas.length === 0) return out;
    out.push(...linhas);
    de += linhas.length;
  }
}
