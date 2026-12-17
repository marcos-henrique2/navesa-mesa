/**
 * Agregações novas da Visão geral (repaginada, PR 3) — módulo PURO: sem React, sem browser.
 *
 * - Composição do estoque (barra 100%) e dias em estoque por faixa (histograma), com o
 *   filtro do Estoque que mostra exatamente os mesmos carros ao clicar.
 * - Vendas por mês (6 barras do Comparativo mensal), com a MESMA conta do comparativo:
 *   mês local (`getFullYear`/`getMonth`) e faturamento por `agregarMargem`.
 * - Filtros completos para o drill-down do Estoque: zera todo filtro antigo da sessão,
 *   senão a contagem que o gráfico mostrava não bate com a tabela.
 *
 * Nenhuma conta existente da tela mudou: estes números são acréscimos.
 */
import type { VeiculoParsed, VendaParsed, CustoDetalhado } from "@/lib/parsers/tipos-nbs";
import { agregarMargem } from "@/lib/analytics/margem";
import { classificarPatio } from "@/lib/inventory/status";

// ─── Filtros do Estoque (drill-down) ─────────────────────────────────────────

/**
 * Valor "sem filtro" de cada chave que a tela de Estoque guarda no sessionStorage
 * (`usePersistedState("veiculos:<chave>")`, ver `useVeiculosTable`). Tem que cobrir TODAS
 * as chaves de `CHAVES_FILTROS_ZERADAS` (exceto `modoPrioridade`, que não é persistido);
 * o teste garante.
 */
export const FILTROS_ESTOQUE_VAZIOS = {
  statusFiltro: "all",
  search: "",
  filtroLoja: "all",
  filtroMarca: "all",
  filtroCor: "all",
  filtroComb: "all",
  filtroSituacao: "all",
  filtroPatio: "all",
  filtroClasse: "all",
  filtroFipe: "all",
  filtroCautelar: "all",
  filtroFlag: "all",
  filtroRepasse: "all",
  filtroReservado: "all",
  filtroConsignado: "all",
  anoMin: "",
  anoMax: "",
  kmMin: "",
  kmMax: "",
  precoMin: "",
  precoMax: "",
  diasMin: "",
  diasMax: "",
  idadeMin: "",
  idadeMax: "",
  margemMin: "",
  margemMax: "",
  dataEntradaDe: "",
  dataEntradaAte: "",
} as const satisfies Record<string, string>;

export type ChaveFiltroEstoque = keyof typeof FILTROS_ESTOQUE_VAZIOS;

/** Todos os filtros do Estoque zerados, com `aplicar` por cima. Passe para `aplicarFiltrosDrillDown`. */
export function filtrosDrillEstoque(aplicar: Partial<Record<ChaveFiltroEstoque, string>>): Record<string, string> {
  return { ...FILTROS_ESTOQUE_VAZIOS, ...aplicar };
}

// ─── Dias em estoque por faixa ───────────────────────────────────────────────

export type FaixaDias = {
  id: "0-30" | "31-60" | "61-90" | "90+";
  /** Texto do eixo ("0 a 30", "mais de 90"). */
  rotulo: string;
  /** Limites inclusivos; null = aberto. Iguais aos campos "Dias em estoque" do Estoque. */
  min: number | null;
  max: number | null;
};

export const FAIXAS_DIAS: readonly FaixaDias[] = [
  { id: "0-30", rotulo: "0 a 30", min: null, max: 30 },
  { id: "31-60", rotulo: "31 a 60", min: 31, max: 60 },
  { id: "61-90", rotulo: "61 a 90", min: 61, max: 90 },
  { id: "90+", rotulo: "mais de 90", min: 91, max: null },
];

export type ContagemFaixa = FaixaDias & {
  qt: number;
  /** Soma do custo de fábrica (`valor_aquisicao`) dos carros da faixa. */
  custo: number;
  /** Filtro do Estoque que lista exatamente estes carros. */
  filtros: Record<string, string>;
};

/** Na faixa? Mesma regra do filtro "Dias em estoque" do Estoque: carro sem `dias_patio` fica de fora. */
function naFaixa(dias: number | null | undefined, f: FaixaDias): boolean {
  if (dias == null) return false;
  if (f.min != null && dias < f.min) return false;
  if (f.max != null && dias > f.max) return false;
  return true;
}

export function contarFaixasDias(veiculos: readonly VeiculoParsed[]): ContagemFaixa[] {
  return FAIXAS_DIAS.map((f) => {
    let qt = 0;
    let custo = 0;
    for (const v of veiculos) {
      if (!naFaixa(v.dias_patio, f)) continue;
      qt++;
      custo += v.valor_aquisicao ?? 0;
    }
    return {
      ...f,
      qt,
      custo,
      filtros: filtrosDrillEstoque({
        diasMin: f.min == null ? "" : String(f.min),
        diasMax: f.max == null ? "" : String(f.max),
      }),
    };
  });
}

// ─── Composição do estoque (barra 100%) ──────────────────────────────────────

export type ChaveComposicao = "disponivel" | "transito" | "preparacao" | "outros";

export type SegmentoComposicao = {
  chave: ChaveComposicao;
  rotulo: string;
  qt: number;
  /**
   * Clique no segmento: filtro do Estoque e quantos carros ele vai listar. `qtNoEstoque`
   * difere de `qt` quando o Estoque não tem filtro exato para o grupo (Disponível abre o
   * "estoque real", que também traz trânsito e parados). null = segmento sem clique.
   */
  destino: { filtros: Record<string, string>; qtNoEstoque: number; descricao: string } | null;
};

const ROTULO_COMPOSICAO: Record<ChaveComposicao, string> = {
  disponivel: "Disponível pra venda",
  transito: "Em trânsito",
  preparacao: "Em preparação",
  outros: "Parados",
};

/**
 * Divide o estoque em Disponível / Em trânsito / Em preparação (+ Parados = bloqueado, oficina
 * externa, documentação e sem classificação, se houver) pela
 * mesma `classificarPatio` dos cards de estoque. Segmentos vazios saem.
 */
export function composicaoEstoque(veiculos: readonly VeiculoParsed[]): SegmentoComposicao[] {
  const grupos: Record<ChaveComposicao, VeiculoParsed[]> = { disponivel: [], transito: [], preparacao: [], outros: [] };
  for (const v of veiculos) {
    const s = classificarPatio(v.patio);
    if (s === "disponivel" || s === "transito" || s === "preparacao") grupos[s].push(v);
    else grupos.outros.push(v);
  }
  const naoPrep = veiculos.length - grupos.preparacao.length;

  const destino = (chave: ChaveComposicao): SegmentoComposicao["destino"] => {
    const cs = grupos[chave];
    if (chave === "preparacao") {
      return { filtros: filtrosDrillEstoque({ statusFiltro: "prep" }), qtNoEstoque: cs.length, descricao: "Só preparação" };
    }
    // Um pátio só (ex.: TRANSITO-LOCAL): o filtro de pátio do Estoque é exato.
    const patios = new Set(cs.map((v) => v.patio.trim()));
    if (patios.size === 1) {
      const [patio] = patios;
      return { filtros: filtrosDrillEstoque({ filtroPatio: patio }), qtNoEstoque: cs.length, descricao: `Pátio ${patio}` };
    }
    if (chave === "disponivel") {
      return { filtros: filtrosDrillEstoque({ statusFiltro: "real" }), qtNoEstoque: naoPrep, descricao: "Só estoque real" };
    }
    return null;
  };

  return (["disponivel", "transito", "preparacao", "outros"] as const)
    .filter((k) => grupos[k].length > 0)
    .map((chave) => ({ chave, rotulo: ROTULO_COMPOSICAO[chave], qt: grupos[chave].length, destino: destino(chave) }));
}

// ─── Vendas por mês ──────────────────────────────────────────────────────────

const MESES_CURTOS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

export type VendasMes = {
  ano: number;
  /** 0–11, mês local (igual ao Comparativo mensal). */
  mes: number;
  rotulo: string;
  qt: number;
  /** Mesmo "Faturamento" do Comparativo mensal (`agregarMargem().valor`). */
  faturamento: number;
};

/**
 * Até `meses` meses terminando no mês da venda mais recente (o "mês atual" do Comparativo
 * mensal), sem inventar meses anteriores à primeira venda carregada. Mês sem venda no meio = 0.
 */
export function vendasPorMes(
  vendas: readonly VendaParsed[],
  custosPorPlaca: Record<string, CustoDetalhado>,
  meses = 6,
): VendasMes[] {
  let maisRecente: Date | null = null;
  let maisAntiga: Date | null = null;
  for (const v of vendas) {
    const d = v.data_venda;
    if (!d) continue;
    if (!maisRecente || d > maisRecente) maisRecente = d;
    if (!maisAntiga || d < maisAntiga) maisAntiga = d;
  }
  if (!maisRecente || !maisAntiga) return [];

  const indice = (d: Date) => d.getFullYear() * 12 + d.getMonth();
  const fim = indice(maisRecente);
  const ini = Math.max(fim - meses + 1, indice(maisAntiga));

  const porMes = new Map<number, VendaParsed[]>();
  for (const v of vendas) {
    if (!v.data_venda) continue;
    const i = indice(v.data_venda);
    if (i < ini || i > fim) continue;
    const lista = porMes.get(i);
    if (lista) lista.push(v);
    else porMes.set(i, [v]);
  }

  const out: VendasMes[] = [];
  for (let i = ini; i <= fim; i++) {
    const lista = porMes.get(i) ?? [];
    const mes = i % 12;
    out.push({
      ano: Math.floor(i / 12),
      mes,
      rotulo: MESES_CURTOS[mes],
      qt: lista.length,
      faturamento: lista.length > 0 ? agregarMargem(lista, custosPorPlaca).valor : 0,
    });
  }
  return out;
}

// ─── Visão por loja: ordenação ───────────────────────────────────────────────

export type DirecaoOrdem = "asc" | "desc";

/**
 * Ordena linhas por uma coluna. Texto em ordem alfabética pt-BR; número com "sem dados"
 * (null) sempre no fim, nas duas direções. Estável (empate mantém a ordem de entrada).
 */
export function ordenarPor<T>(linhas: readonly T[], valor: (l: T) => string | number | null, direcao: DirecaoOrdem): T[] {
  const sinal = direcao === "asc" ? 1 : -1;
  return linhas
    .map((l, i) => ({ l, i, v: valor(l) }))
    .sort((a, b) => {
      if (a.v == null || b.v == null) return a.v == null && b.v == null ? a.i - b.i : a.v == null ? 1 : -1;
      const c = typeof a.v === "string" && typeof b.v === "string"
        ? a.v.localeCompare(b.v, "pt-BR")
        : Number(a.v) - Number(b.v);
      return c !== 0 ? c * sinal : a.i - b.i;
    })
    .map((x) => x.l);
}
