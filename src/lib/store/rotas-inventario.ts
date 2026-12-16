/**
 * Rotas que NÃO leem o inventário (vendas/veículos/custos do store) e por isso
 * não esperam o `DataGate`. A carga continua rodando em segundo plano — ao
 * navegar pra uma tela que usa o store, os dados já estão (ou ficam) prontos.
 *
 * Lista de EXCLUSÃO de propósito: rota nova ou fora daqui espera a carga (seguro
 * por padrão — tela que lê o store antes da hora mostraria número errado).
 * `tests/rotas-inventario.test.ts` percorre o grafo de imports de cada page.tsx e
 * falha se uma rota daqui passar a importar o store.
 */
const PREFIXOS_SEM_INVENTARIO = [
  "/chat-ia",
  "/conferencia-auto-avaliar",
  "/configuracoes",
  "/login",
  "/mesa",
  "/precificar",
  "/repasses/anuncio",
  "/repasses/importar",
  "/vendas-usados-matriz",
] as const;

/** `/leads` (lista) é livre; `/leads/[id]` usa o store (OferecerCarroModal). */
const EXATAS_SEM_INVENTARIO = ["/leads"] as const;

/** `/repasses/[id]/interessados` é livre; `/repasses` (lista) usa o store. */
const PADROES_SEM_INVENTARIO = [/^\/repasses\/[^/]+\/interessados\/?$/] as const;

export function rotaUsaInventario(pathname: string): boolean {
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if ((EXATAS_SEM_INVENTARIO as readonly string[]).includes(p)) return false;
  if (PREFIXOS_SEM_INVENTARIO.some((pre) => p === pre || p.startsWith(`${pre}/`))) return false;
  if (PADROES_SEM_INVENTARIO.some((re) => re.test(p))) return false;
  return true;
}
