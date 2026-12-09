/**
 * Tipos da Mesa de precificação (Fatia 1). Espelham a migration 057.
 * Dinheiro sempre em reais com centavos (numeric(12,2) no banco).
 */

/** Status derivado de `mesa_rodada_resumo`. */
export type StatusRodada =
  | "cancelada"
  | "aguardando_planilha"
  | "conferida"
  | "publicada"
  | "publicando"
  | "decidida";

/** Snapshot do carro na geração (`mesa_rodada_item`). */
export type ItemRodada = {
  id: number;
  ordem: number;
  chassi: string;
  placa: string;
  cod_empresa: number | null;
  loja_nome: string | null;
  patio: string | null;
  marca: string | null;
  modelo: string | null;
  ano_fabricacao: number | null;
  ano_modelo: number | null;
  km: number | null;
  cor: string | null;
  dias_patio: number | null;
  custo_entrada: number | null;
  valoriza: number | null;
  custo_real: number | null;
  fipe: number | null;
  preco_venda: number | null;
};

/** Item ainda sem `id` (antes de `mesa_criar_rodada`). */
export type ItemRodadaNovo = Omit<ItemRodada, "id"> & { veiculo_id_origem: number | null };

/** Versão vigente da decisão (`mesa_decisao_vigente`). */
export type DecisaoVigente = {
  id: number;
  item_id: number;
  valor_minimo: number | null;
  valor_compre_por: number | null;
  observacao: string | null;
  origem: "xlsx" | "manual";
  publicado_em: string | null;
  criado_em: string;
};

/** Filtros gravados em `mesa_rodada.filtros`. */
export type FiltrosRodada = {
  versao: 1;
  loja: string | null;
  patio: string | null;
  extras: { rotulo: string; valor: string }[];
  tela: Record<string, unknown>;
};

/** Linha de `mesa_rodada_resumo`. */
export type RodadaResumo = {
  id: string;
  numero: number;
  criado_em: string;
  filtros: FiltrosRodada | null;
  total_itens: number;
  cancelada_em: string | null;
  uploads: number;
  ultimo_upload_em: string | null;
  decididos: number;
  incompletos: number;
  publicados: number;
  pendentes_publicacao: number;
  ultima_conferencia_id: number | null;
  ultima_conferencia_em: string | null;
  divergencias_total: number;
  divergencias_abertas: number;
  status: StatusRodada;
  pode_excluir: boolean;
};

/** Cabeçalho da rodada usado para gerar/baixar o XLSX. */
export type CabecalhoRodada = {
  id: string;
  numero: number;
  criado_em: string;
  filtros: FiltrosRodada | null;
};

/** Rótulo humano "R014". */
export function rotuloRodada(numero: number): string {
  return `R${String(numero).padStart(3, "0")}`;
}

/** Segmento da URL → número da rodada ("14", "R014", "r14"). `null` se inválido. */
export function numeroDoSegmento(seg: string): number | null {
  let texto: string;
  try {
    texto = decodeURIComponent(seg);
  } catch {
    return null; // "%E0%A4%A" etc.: URI malformada vira "não encontrada", não erro 500
  }
  const m = /^r?0*(\d+)$/i.exec(texto.trim());
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Arredonda reais ao centavo (evita 0.1 + 0.2). */
export function arredondarCentavo(v: number): number {
  return Math.round(v * 100) / 100;
}

/** Reais → centavos inteiros (comparação exata). */
export function centavos(v: number): number {
  return Math.round(v * 100);
}
