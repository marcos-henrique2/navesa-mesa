/**
 * VENDAS USADOS MATRIZ — filtro rápido (recorte) por vendedor e origem.
 *
 * Vale para os números e gráficos das abas Resumo, Evolução, Vendedores e Margens (a aba
 * Vendas tem os próprios filtros). Função PURA: só escolhe linhas, nunca recalcula nada — os
 * números do recorte saem das MESMAS funções do painel (`metricasDe`, `resumirPainelMatriz`…)
 * aplicadas às linhas escolhidas. Com o recorte vazio, devolve a MESMA lista (mesma
 * referência), então todo número fica idêntico ao de antes.
 *
 * Classificação reaproveitada: `chaveVendedor` (filtrar-vendas.ts) e `classificarOrigem`
 * (tipos.ts) — as mesmas da aba Vendas, para o "Ver vendas" de um card no recorte devolver a
 * mesma quantidade do card.
 */

import { chaveVendedor, rotuloVendedor, type FiltrosVendas } from "./filtrar-vendas";
import { classificarOrigem, type LinhaVendaMatriz, type OrigemChave } from "./tipos";

export type RecorteRapido = {
  /** `chaveVendedor` — `null` = todos. */
  vendedor: string | null;
  origem: OrigemChave | null;
};

export const RECORTE_VAZIO: RecorteRapido = { vendedor: null, origem: null };

export function recorteAtivo(r: RecorteRapido): boolean {
  return r.vendedor != null || r.origem != null;
}

export function filtrarRapido(linhas: LinhaVendaMatriz[], r: RecorteRapido, codEmpresa: number): LinhaVendaMatriz[] {
  if (!recorteAtivo(r)) return linhas;
  return linhas.filter(
    (l) => (r.vendedor == null || chaveVendedor(l) === r.vendedor) && (r.origem == null || classificarOrigem(l, codEmpresa) === r.origem),
  );
}

export type OpcaoVendedorRapido = { chave: string; rotulo: string; qtd: number };

/**
 * Vendedores do mês para os chips: mais vendas primeiro, empate por nome. Auto Avaliar e
 * "sem vendedor" entram como chaves próprias (assim a soma dos chips = total do mês). Um
 * vendedor selecionado que não vendeu no mês continua na lista (com 0), para dar para desfazer.
 */
export function opcoesVendedorRapido(linhas: LinhaVendaMatriz[], selecionado: string | null): OpcaoVendedorRapido[] {
  const cont = new Map<string, number>();
  for (const l of linhas) {
    const k = chaveVendedor(l);
    cont.set(k, (cont.get(k) ?? 0) + 1);
  }
  if (selecionado != null && !cont.has(selecionado)) cont.set(selecionado, 0);
  return [...cont.entries()]
    .map(([chave, qtd]) => ({ chave, rotulo: rotuloVendedor(chave), qtd }))
    .sort((a, b) => b.qtd - a.qtd || a.rotulo.localeCompare(b.rotulo, "pt-BR"));
}

/**
 * Filtro da aba Vendas a partir de um card do recorte: o recorte entra junto, para a lista
 * devolver exatamente a quantidade do card. O filtro do card prevalece no que ele define.
 */
export function filtroVendasComRecorte(r: RecorteRapido, filtro: Partial<FiltrosVendas>): Partial<FiltrosVendas> {
  return {
    ...(r.vendedor != null ? { vendedor: r.vendedor } : {}),
    ...(r.origem != null ? { origem: r.origem } : {}),
    ...filtro,
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// URL (rv = vendedor, ro = origem) — separado de lerEstadoUrl para não mexer nos filtros da aba Vendas
// ═══════════════════════════════════════════════════════════════════════════

const ORIGEM_URL: Record<OrigemChave, string> = { proprio: "proprio", outras: "outras", naoIdentificada: "naoident" };
const ORIGEM_DE_URL = new Map((Object.entries(ORIGEM_URL) as [OrigemChave, string][]).map(([k, v]) => [v, k]));

export function lerRecorteUrl(sp: URLSearchParams): RecorteRapido {
  return {
    vendedor: sp.get("rv") || null,
    origem: ORIGEM_DE_URL.get(sp.get("ro") ?? "") ?? null,
  };
}

/** Acrescenta o recorte a uma query pronta ("" ou "?a=1"). */
export function comRecorteNaUrl(query: string, r: RecorteRapido): string {
  if (!recorteAtivo(r)) return query;
  const sp = new URLSearchParams(query);
  if (r.vendedor != null) sp.set("rv", r.vendedor);
  if (r.origem != null) sp.set("ro", ORIGEM_URL[r.origem]);
  return `?${sp.toString()}`;
}
