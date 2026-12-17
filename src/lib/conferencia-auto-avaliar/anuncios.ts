/**
 * Núcleo PURO da evolução da Conferência Auto Avaliar (Story 2.3a): das exportações novas
 * (`AnuncioLido[]`) para o que a tela mostra — agrupamento por placa, equivalência com o
 * "Veículos em Oferta" (CA8), alertas de desempenho (CA20–CA25, CA48), saída da oferta (CA26),
 * cruzamentos novos com o NBS (CA27, CA28, CA32) e histórico de preço (CA33–CA34).
 *
 * NADA aqui muda a regra antiga: a entrada nova (`entradasDosAnuncios`) alimenta o MESMO
 * `classificarConferencia` de `classificar.ts`.
 *
 * Toda regra que depende de tempo recebe o "agora" como parâmetro (CA25). Nenhuma regra usa a
 * Validade como alerta (Q3) — ela só entra como referência de "desde quando saiu da oferta".
 * Nenhuma regra usa "Compra" (CA19/CA49).
 *
 * 100% PURO: sem I/O, sem `Date.now()`, sem rede, sem banco.
 */

import type {
  AnuncioLido,
  MetaFonteAA,
  SituacaoAA,
  StatusDisponivelAA,
  VeiculoDisponivelAA,
} from "@/lib/auto-avaliar/anuncios/tipos";
import {
  ANUNCIANTES_AUTO_AVALIAR,
  COD_EMPRESA_AEROPORTO,
  mapeamentoDoAnunciante,
  type AnuncianteMapeado,
} from "@/lib/auto-avaliar/anunciantes";
import type { EntradaConferencia, ResumoConferencia } from "@/lib/conferencia-auto-avaliar/classificar";
import { hojeLocal } from "@/lib/utils/data-local";
import { classificarPatio } from "@/lib/inventory/status";
import { placaOutroFormato } from "@/lib/utils/placa";

// ─── Parâmetros (defaults das Q4/Q5/Q6, confirmados pelo Marcos em 16/12/2026) ───────────────

export type ParametrosAA = {
  /** Janela do "Sem visualização" (Q5). */
  janelaVisualizacaoDias: number;
  /** "> 90 dias" no Auto Avaliar (CA21). */
  limiteDias: number;
  /** Carência do "Fora de oferta" em dias úteis (Q4). */
  carenciaForaDeOfertaDiasUteis: number;
  /** Carência do "Vendido no Auto Avaliar, sem venda no NBS" em dias úteis (Q6). */
  carenciaVendidoSemNbsDiasUteis: number;
};

export const PARAMETROS_AA: ParametrosAA = {
  janelaVisualizacaoDias: 7,
  limiteDias: 90,
  carenciaForaDeOfertaDiasUteis: 2,
  carenciaVendidoSemNbsDiasUteis: 3,
};

// ─── Datas (calendário de São Paulo) ─────────────────────────────────────────

const DIA_MS = 86_400_000;

/** Instante ISO → dia YYYY-MM-DD no calendário de São Paulo. */
export function diaSaoPaulo(iso: string): string {
  return hojeLocal(new Date(iso));
}

function diaUtc(ymd: string): number {
  const [a, m, d] = ymd.split("-").map(Number);
  return Date.UTC(a, m - 1, d);
}

/** Dias de calendário entre dois dias YYYY-MM-DD (ate − de). */
export function diasCorridos(deYmd: string, ateYmd: string): number {
  return Math.round((diaUtc(ateYmd) - diaUtc(deYmd)) / DIA_MS);
}

/**
 * Dias úteis (segunda a sexta, sem feriado) DEPOIS de `de` até `ate`, inclusive:
 * de sexta para segunda = 1; do mesmo dia = 0.
 */
export function diasUteisEntre(deYmd: string, ateYmd: string): number {
  let n = 0;
  for (let t = diaUtc(deYmd) + DIA_MS; t <= diaUtc(ateYmd); t += DIA_MS) {
    const dow = new Date(t).getUTCDay();
    if (dow !== 0 && dow !== 6) n++;
  }
  return n;
}

/** "3 h", "2 dias" — para "Aguardando aprovação há …". */
export function duracaoCurta(ms: number): string {
  const horas = Math.max(0, Math.floor(ms / 3_600_000));
  if (horas < 1) return "menos de 1 h";
  if (horas < 24) return `${horas} h`;
  const dias = Math.floor(horas / 24);
  return dias === 1 ? "1 dia" : `${dias} dias`;
}

// ─── Agrupamento por placa ───────────────────────────────────────────────────

export type TransicaoPreco = {
  /** Anúncio anterior (mais antigo) e o seguinte. */
  de_numero: number;
  para_numero: number;
  minimo: { de: number | null; para: number | null } | null;
  compre_por: { de: number | null; para: number | null } | null;
};

export type PlacaAA = {
  placa_norm: string;
  placa_raw: string;
  /** Anúncio mais recente: define a Situação no Auto Avaliar e a Loja (E8, E9). */
  atual: AnuncioLido;
  /** Todos os anúncios da placa na janela, mais recente primeiro. */
  anuncios: AnuncioLido[];
  /** Anúncios novos depois do primeiro da janela. */
  republicacoes: number;
  /** Transições com mudança de Mínimo ou Compre por, mais recente primeiro (CA33/CA34). */
  transicoes: TransicaoPreco[];
};

/** Mais recente primeiro: maior Inclusão; empate (E1) pelo maior número. Sem data vai para o fim. */
function maisRecentePrimeiro(a: AnuncioLido, b: AnuncioLido): number {
  if (a.inclusao !== b.inclusao) {
    if (a.inclusao === null) return 1;
    if (b.inclusao === null) return -1;
    return a.inclusao < b.inclusao ? 1 : -1;
  }
  return b.numero - a.numero;
}

/** Agrupa por placa normalizada. Anúncio sem placa fica de fora (E5 — o parser já avisou). */
export function agruparPorPlaca(anuncios: ReadonlyArray<AnuncioLido>): PlacaAA[] {
  const grupos = new Map<string, AnuncioLido[]>();
  for (const a of anuncios) {
    if (a.placa_norm === "") continue;
    const g = grupos.get(a.placa_norm);
    if (g) g.push(a);
    else grupos.set(a.placa_norm, [a]);
  }
  const out: PlacaAA[] = [];
  for (const [placa_norm, lista] of grupos) {
    const ordenados = [...lista].sort(maisRecentePrimeiro);
    const transicoes: TransicaoPreco[] = [];
    for (let i = 0; i < ordenados.length - 1; i++) {
      const novo = ordenados[i];
      const velho = ordenados[i + 1];
      const mudouMin = novo.minimo !== velho.minimo;
      const mudouCp = novo.compre_por !== velho.compre_por;
      if (!mudouMin && !mudouCp) continue;
      transicoes.push({
        de_numero: velho.numero,
        para_numero: novo.numero,
        minimo: mudouMin ? { de: velho.minimo, para: novo.minimo } : null,
        compre_por: mudouCp ? { de: velho.compre_por, para: novo.compre_por } : null,
      });
    }
    out.push({
      placa_norm,
      placa_raw: ordenados[0].placa_raw || placa_norm,
      atual: ordenados[0],
      anuncios: ordenados,
      republicacoes: ordenados.length - 1,
      transicoes,
    });
  }
  return out.sort((a, b) => a.placa_norm.localeCompare(b.placa_norm));
}

// ─── Equivalência com o "Veículos em Oferta" (CA8) ───────────────────────────

/**
 * Universo de entrada de `classificarConferencia` a partir das exportações novas: UMA entrada
 * por placa cujo Anúncio mais recente está Em oferta, de todas as lojas — o mesmo universo do
 * `.xls` "Veículos em Oferta".
 */
export function entradasDosAnuncios(placas: ReadonlyArray<PlacaAA>): EntradaConferencia[] {
  return placas
    .filter((p) => p.atual.situacao === "em_oferta")
    .map((p, i) => {
      const comVeiculo = p.anuncios.find((a) => a.marca !== null || a.modelo !== null);
      return {
        linha: i + 2,
        loja: p.atual.anunciante,
        placa_raw: p.placa_raw,
        placa_norm: p.placa_norm,
        marca: comVeiculo?.marca ?? null,
        modelo: comVeiculo ? [comVeiculo.modelo, comVeiculo.versao].filter(Boolean).join(" ") || null : p.atual.veiculo_descricao,
      };
    });
}

// ─── Alertas de desempenho ───────────────────────────────────────────────────

export type ChaveAlertaAA =
  | "sem_compre_por"
  | "minimo_acima"
  | "oferta_abaixo"
  | "oferta_atingiu"
  | "sem_visualizacao"
  | "mais_90_dias"
  | "aguardando_aprovacao";

export type TomAlertaAA = "neg" | "warn" | "pos" | "info";

export type AlertaAA = { chave: ChaveAlertaAA; texto: string; tom: TomAlertaAA };

/** Maior oferta como % do Mínimo, arredondado. `null` se faltar um dos dois. */
export function percentualDoMinimo(maior: number | null, minimo: number | null): number | null {
  if (maior === null || minimo === null || minimo <= 0) return null;
  return Math.round((maior / minimo) * 100);
}

/**
 * Soma das visualizações dos anúncios da placa incluídos nos últimos `dias` (CA20), SEMPRE com o
 * anúncio atual (mesmo sem Inclusão legível). `null` quando não dá para calcular (sem Resultados
 * Gerenciais, ou anúncio da janela sem o dado).
 */
export function visualizacoesNaJanela(p: PlacaAA, agora: Date, dias: number): number | null {
  const limite = agora.getTime() - dias * DIA_MS;
  let soma = 0;
  for (const a of p.anuncios) {
    if (a !== p.atual && (a.inclusao === null || Date.parse(a.inclusao) < limite)) continue;
    if (a.visualizacoes === null) return null;
    soma += a.visualizacoes;
  }
  return soma;
}

/**
 * "Sem visualização em N dias" — nunca pelo anúncio do dia sozinho: exige que a janela tenha
 * algum anúncio de antes de hoje (o carro está no ar há mais de um dia).
 */
function semVisualizacao(p: PlacaAA, agora: Date, dias: number): boolean {
  if (p.atual.situacao !== "em_oferta") return false;
  const soma = visualizacoesNaJanela(p, agora, dias);
  if (soma !== 0) return false;
  const hoje = hojeLocal(agora);
  const limite = agora.getTime() - dias * DIA_MS;
  return p.anuncios.some((a) => a.inclusao !== null && Date.parse(a.inclusao) >= limite && diaSaoPaulo(a.inclusao) < hoje);
}

/** Selos da placa pelo Anúncio mais recente. Ordem = gravidade (vermelho primeiro). */
export function alertasDaPlaca(p: PlacaAA, agora: Date, params: ParametrosAA = PARAMETROS_AA): AlertaAA[] {
  const a = p.atual;
  const out: AlertaAA[] = [];
  // CA48: no ar sem preço de compra imediata (0 já virou ausência no parser, CA7).
  if (a.situacao === "em_oferta" && a.compre_por === null) {
    out.push({ chave: "sem_compre_por", texto: "Anúncio sem Compre por", tom: "neg" });
  }
  // CA22: só com Compre por > 0.
  if (a.compre_por !== null && a.compre_por > 0 && a.minimo !== null && a.minimo > a.compre_por) {
    out.push({ chave: "minimo_acima", texto: "Mínimo acima do Compre por", tom: "neg" });
  }
  // CA23
  const pct = percentualDoMinimo(a.maior_oferta, a.minimo);
  if (pct !== null && a.maior_oferta !== null && a.minimo !== null) {
    if (a.maior_oferta < a.minimo) out.push({ chave: "oferta_abaixo", texto: `Oferta a ${pct}% do Mínimo`, tom: "warn" });
    else out.push({ chave: "oferta_atingiu", texto: "Oferta atingiu o Mínimo", tom: "pos" });
  }
  // CA20
  if (semVisualizacao(p, agora, params.janelaVisualizacaoDias)) {
    out.push({ chave: "sem_visualizacao", texto: `Sem visualização em ${params.janelaVisualizacaoDias} dias`, tom: "warn" });
  }
  // CA21
  if (a.dias_no_auto_avaliar !== null && a.dias_no_auto_avaliar > params.limiteDias) {
    out.push({ chave: "mais_90_dias", texto: `> ${params.limiteDias} dias`, tom: "warn" });
  }
  // CA24
  if (a.situacao === "pendente" || a.situacao === "esperando_aprovacao") {
    const ha = a.inclusao ? ` há ${duracaoCurta(agora.getTime() - Date.parse(a.inclusao))}` : "";
    out.push({ chave: "aguardando_aprovacao", texto: `Aguardando aprovação no Auto Avaliar${ha}`, tom: "info" });
  }
  return out;
}

// ─── Saída da oferta (CA26) ──────────────────────────────────────────────────

export type SaidaDaOferta = {
  tipo: "fora_de_oferta" | "aguardando_republicacao";
  /** Desde quando está fora (ISO) — a Validade, se já passou; senão a Inclusão. */
  desde: string | null;
  dias_uteis: number | null;
};

/**
 * Referência de "desde quando": a exportação não traz a hora da suspensão. Usa a Validade do
 * anúncio quando ela já passou (o anúncio acabou ali); senão a Inclusão (suspenso antes de
 * vencer — os anúncios vivem ~8–10 h, então cai na carência de qualquer jeito).
 */
function desdeQuando(a: AnuncioLido, agora: Date): string | null {
  if (a.validade !== null && Date.parse(a.validade) <= agora.getTime()) return a.validade;
  return a.inclusao;
}

/** `null` quando o anúncio mais recente não está Suspenso nem Inativo. */
export function saidaDaOferta(p: PlacaAA, agora: Date, params: ParametrosAA = PARAMETROS_AA): SaidaDaOferta | null {
  const s = p.atual.situacao;
  if (s !== "suspenso" && s !== "inativo") return null;
  const desde = desdeQuando(p.atual, agora);
  const dias_uteis = desde === null ? null : diasUteisEntre(diaSaoPaulo(desde), hojeLocal(agora));
  const fora = dias_uteis !== null && dias_uteis > params.carenciaForaDeOfertaDiasUteis;
  return { tipo: fora ? "fora_de_oferta" : "aguardando_republicacao", desde, dias_uteis };
}

/** Exportação filtrada só por Em oferta (CA12): os grupos que dependem de quem saiu ficam vazios com motivo. */
export function exportacaoSoEmOferta(meta: Pick<MetaFonteAA, "situacoes_presentes">): boolean {
  return meta.situacoes_presentes.every((s) => s === "em_oferta");
}

/**
 * A exportação não tem nenhum anúncio Suspenso nem Vendido (L5 da QA): com Status = Todos em 30 dias
 * isso não acontece na prática, então provavelmente o filtro do portal estava errado. Vale para
 * qualquer combinação de situações, não só "só Em oferta".
 */
export function exportacaoSemSaidas(meta: Pick<MetaFonteAA, "situacoes_presentes">): boolean {
  return !meta.situacoes_presentes.includes("suspenso") && !meta.situacoes_presentes.includes("vendido");
}

// ─── Cruzamentos com o NBS ───────────────────────────────────────────────────

/** Linha de `veiculos_atual` que os cruzamentos usam. */
export type VeiculoEstoqueAA = {
  placa_norm: string;
  placa_raw: string;
  cod_empresa: number;
  patio: string | null;
  /** Data de entrada (YYYY-MM-DD ou ISO). */
  data_entrada: string | null;
  marca: string | null;
  modelo: string | null;
  ano_modelo: number | null;
};

/** Venda mais recente da placa no NBS. */
export type VendaNbsAA = { data_venda: string | null };

/**
 * Preparação pela regra ÚNICA do projeto (`classificarPatio`, a mesma do Estoque). A coluna gerada
 * `patio_eh_preparacao` da 001 não existe no banco de produção (conferido em 16/12/2026) nem é
 * exposta por `veiculos_atual`, então não há flag do banco para ler.
 */
export function ehPreparacao(patio: string | null): boolean {
  return classificarPatio(patio) === "preparacao";
}

// ─── Placa antiga × Mercosul ─────────────────────────────────────────────────

/**
 * Busca por placa aceitando a mesma placa no outro formato (antigo ↔ Mercosul, ex.: QKF8670 ↔
 * QKF8G70): o portal e o NBS podem ter gravado formatos diferentes do MESMO carro. Vale para todos
 * os cruzamentos novos (anúncios e Disponíveis). A classificação antiga (`classificar.ts`) não muda.
 */
export function pelaPlaca<T>(map: ReadonlyMap<string, T>, placa: string): T | null {
  if (placa === "") return null;
  const v = map.get(placa);
  if (v !== undefined) return v;
  const outra = placaOutroFormato(placa);
  return outra === null ? null : map.get(outra) ?? null;
}

export function temPlaca(set: ReadonlySet<string>, placa: string): boolean {
  if (placa === "") return false;
  if (set.has(placa)) return true;
  const outra = placaOutroFormato(placa);
  return outra !== null && set.has(outra);
}

/** Venda mais recente entre os dois formatos da placa (sem data perde para com data). */
export function vendaDaPlaca(vendas: ReadonlyMap<string, VendaNbsAA>, placa: string): VendaNbsAA | null {
  if (placa === "") return null;
  const a = vendas.get(placa) ?? null;
  const outra = placaOutroFormato(placa);
  const b = outra === null ? null : vendas.get(outra) ?? null;
  if (!a || !b) return a ?? b;
  if (a.data_venda === null) return b;
  if (b.data_venda === null) return a;
  return a.data_venda >= b.data_venda ? a : b;
}

/** Dia YYYY-MM-DD de um DATE ou de um timestamptz (este, no calendário de São Paulo). */
function diaDe(valor: string): string {
  return valor.length > 10 ? diaSaoPaulo(valor) : valor;
}

/**
 * A venda vale para o anúncio só se não for ANTERIOR à referência (M1 da QA): a mesma placa pode
 * ter sido vendida antes e recomprada. Venda sem data, ou referência desconhecida, vale.
 */
function vendaValida(venda: VendaNbsAA | null, referencia: string | null): VendaNbsAA | null {
  if (!venda) return null;
  if (venda.data_venda === null || referencia === null) return venda;
  return diaDe(venda.data_venda) >= diaDe(referencia) ? venda : null;
}

export type EstadoForaDeOferta =
  /** CA27: no estoque da Loja do anunciante, fora de Preparação → "republicar?". */
  | "republicar"
  /** No estoque, mas de Loja fora do mapa do anunciante (mapa a confirmar): aviso, não alerta. */
  | "estoque_outra_loja"
  /** Anunciante sem mapa: cruzamento por Loja pulado (CA30). */
  | "sem_mapa"
  | "preparacao"
  | "vendido_nbs"
  | "fora_do_estoque";

export type ItemForaDeOferta = {
  placa: PlacaAA;
  saida: SaidaDaOferta;
  estado: EstadoForaDeOferta;
  veiculo: VeiculoEstoqueAA | null;
  venda: VendaNbsAA | null;
};

export function cruzarForaDeOferta(
  placas: ReadonlyArray<PlacaAA>,
  agora: Date,
  estoque: ReadonlyMap<string, VeiculoEstoqueAA>,
  vendas: ReadonlyMap<string, VendaNbsAA>,
  params: ParametrosAA = PARAMETROS_AA,
  mapa: readonly AnuncianteMapeado[] = ANUNCIANTES_AUTO_AVALIAR,
): { fora: ItemForaDeOferta[]; carencia: ItemForaDeOferta[] } {
  const fora: ItemForaDeOferta[] = [];
  const carencia: ItemForaDeOferta[] = [];
  for (const p of placas) {
    const saida = saidaDaOferta(p, agora, params);
    if (!saida) continue;
    const veiculo = pelaPlaca(estoque, p.placa_norm);
    // CA27: venda anterior à entrada do carro que está no estoque é de uma passagem antiga da placa.
    const venda = vendaValida(vendaDaPlaca(vendas, p.placa_norm), veiculo?.data_entrada ?? null);
    let estado: EstadoForaDeOferta;
    if (venda) estado = "vendido_nbs";
    else if (!veiculo) estado = "fora_do_estoque";
    else if (ehPreparacao(veiculo.patio)) estado = "preparacao";
    else {
      const m = mapeamentoDoAnunciante(p.atual.anunciante, mapa);
      if (!m) estado = "sem_mapa";
      else estado = m.cod_empresas.includes(veiculo.cod_empresa) ? "republicar" : "estoque_outra_loja";
    }
    const item: ItemForaDeOferta = { placa: p, saida, estado, veiculo, venda };
    (saida.tipo === "fora_de_oferta" ? fora : carencia).push(item);
  }
  const porTempo = (a: ItemForaDeOferta, b: ItemForaDeOferta) =>
    (b.saida.dias_uteis ?? -1) - (a.saida.dias_uteis ?? -1) || a.placa.placa_norm.localeCompare(b.placa.placa_norm);
  return { fora: fora.sort(porTempo), carencia: carencia.sort(porTempo) };
}

export type ItemVendidoAA = {
  placa: PlacaAA;
  venda: VendaNbsAA | null;
  /** Sem venda no NBS e passou da carência da Q6 → amarelo. */
  atrasado: boolean;
};

/** CA28: placas cujo Anúncio mais recente está Vendido no Auto Avaliar. */
export function cruzarVendidosNoAA(
  placas: ReadonlyArray<PlacaAA>,
  agora: Date,
  vendas: ReadonlyMap<string, VendaNbsAA>,
  params: ParametrosAA = PARAMETROS_AA,
): ItemVendidoAA[] {
  return placas
    .filter((p) => p.atual.situacao === "vendido")
    .map((p) => {
      // CA28: só vale venda a partir da inclusão do primeiro anúncio da placa na janela.
      const primeiro = p.anuncios[p.anuncios.length - 1];
      const venda = vendaValida(vendaDaPlaca(vendas, p.placa_norm), primeiro.inclusao);
      const desde = desdeQuando(p.atual, agora);
      const dias = desde === null ? 0 : diasUteisEntre(diaSaoPaulo(desde), hojeLocal(agora));
      return { placa: p, venda, atrasado: !venda && dias > params.carenciaVendidoSemNbsDiasUteis };
    });
}

export type ItemNaoAnunciado = {
  veiculo: VeiculoEstoqueAA;
  dias_desde_entrada: number | null;
  /**
   * O carro está na lista "Veículos Disponíveis" do portal: cadastrado no Auto Avaliar, só sem
   * anúncio no ar. Continua no grupo (a decisão do grupo está pendente), mas a tela NÃO pode
   * sugerir que ele nunca esteve no portal. `null` sem o arquivo de Disponíveis ou fora dele.
   */
  cadastrado_no_portal: VeiculoDisponivelAA | null;
};

/**
 * CA32 — No estoque e não anunciado: Loja Aeroporto (`cod_empresa = 2`, nunca Pátio), fora de
 * Preparação, sem NENHUM Anúncio na janela (de qualquer anunciante). Maior tempo primeiro.
 * Placa com anúncio Suspenso/Inativo não entra aqui (é Fora de oferta): basta ter anúncio.
 */
export function naoAnunciados(
  estoque: ReadonlyArray<VeiculoEstoqueAA>,
  placasComAnuncio: ReadonlySet<string>,
  agora: Date,
  codEmpresa: number = COD_EMPRESA_AEROPORTO,
  disponiveisPorPlaca: ReadonlyMap<string, VeiculoDisponivelAA> = new Map(),
): ItemNaoAnunciado[] {
  const hoje = hojeLocal(agora);
  return estoque
    .filter((v) => v.cod_empresa === codEmpresa && v.placa_norm !== "" && !ehPreparacao(v.patio) && !temPlaca(placasComAnuncio, v.placa_norm))
    .map((v) => ({
      veiculo: v,
      dias_desde_entrada: v.data_entrada ? diasCorridos(diaDe(v.data_entrada), hoje) : null,
      cadastrado_no_portal: pelaPlaca(disponiveisPorPlaca, v.placa_norm),
    }))
    .sort((a, b) => (b.dias_desde_entrada ?? -1) - (a.dias_desde_entrada ?? -1) || a.veiculo.placa_norm.localeCompare(b.veiculo.placa_norm));
}

// ─── Rótulos ─────────────────────────────────────────────────────────────────

export const ROTULO_SITUACAO_AA: Record<SituacaoAA, string> = {
  em_oferta: "Em oferta",
  esperando_aprovacao: "Esperando aprovação",
  pendente: "Pendente",
  inativo: "Inativo",
  suspenso: "Suspenso",
  vendido: "Vendido",
  desconhecida: "Desconhecida",
};

// ─── Visão geral por placa: está no sistema ou não (pedido do Marcos, 17/12/2026) ───────────

export type ItemPresencaAA = {
  placa: PlacaAA;
  /** A placa está em `veiculos_atual` (qualquer Loja, qualquer Pátio, inclusive Preparação). */
  no_sistema: boolean;
  veiculo: VeiculoEstoqueAA | null;
  /** Achada no estoque pela mesma placa no outro formato (antigo ↔ Mercosul). */
  outro_formato: boolean;
  /**
   * Só para quem NÃO está no sistema: venda no NBS a partir da inclusão do primeiro anúncio da
   * placa na janela (mesma regra `vendaValida` do CA28). `null` = não encontrada.
   */
  venda: VendaNbsAA | null;
};

export type LinhaPresencaAA = { situacao: SituacaoAA; sim: ItemPresencaAA[]; nao: ItemPresencaAA[] };

/** Ordem das linhas do quadro: as três que o Marcos usa primeiro, depois as outras que aparecerem. */
const ORDEM_SITUACAO_QUADRO: readonly SituacaoAA[] = [
  "em_oferta",
  "suspenso",
  "vendido",
  "inativo",
  "esperando_aprovacao",
  "pendente",
  "desconhecida",
];

/**
 * Quadro Situação no Auto Avaliar (pelo anúncio mais recente da placa) × No sistema (Sim/Não).
 * Uma placa conta uma vez só. Só aparecem as situações presentes no arquivo; Em oferta, Suspenso
 * e Vendido aparecem sempre (zeradas se for o caso), para o quadro ter sempre a mesma forma.
 * Não muda a classificação antiga nem os grupos de alerta: é só uma leitura a mais.
 */
export function quadroPresencaNoSistema(
  placas: ReadonlyArray<PlacaAA>,
  estoquePorPlaca: ReadonlyMap<string, VeiculoEstoqueAA>,
  vendas: ReadonlyMap<string, VendaNbsAA>,
): LinhaPresencaAA[] {
  const linhas = new Map<SituacaoAA, LinhaPresencaAA>(
    (["em_oferta", "suspenso", "vendido"] as const).map((s) => [s, { situacao: s, sim: [], nao: [] }]),
  );
  for (const p of placas) {
    const s = p.atual.situacao;
    let linha = linhas.get(s);
    if (!linha) {
      linha = { situacao: s, sim: [], nao: [] };
      linhas.set(s, linha);
    }
    const veiculo = pelaPlaca(estoquePorPlaca, p.placa_norm);
    if (veiculo) {
      linha.sim.push({ placa: p, no_sistema: true, veiculo, outro_formato: veiculo.placa_norm !== p.placa_norm, venda: null });
    } else {
      const primeiro = p.anuncios[p.anuncios.length - 1];
      const venda = vendaValida(vendaDaPlaca(vendas, p.placa_norm), primeiro.inclusao);
      linha.nao.push({ placa: p, no_sistema: false, veiculo: null, outro_formato: false, venda });
    }
  }
  return ORDEM_SITUACAO_QUADRO.flatMap((s) => {
    const l = linhas.get(s);
    return l ? [l] : [];
  });
}

// ─── Veículos Disponíveis: painel do portal e "está no sistema?" (17/12/2026) ─────────────

/**
 * Placas do estoque que diferem da placa dada em EXATAMENTE 1 caractere, na mesma posição
 * (provável erro de digitação no portal). Só placas de 7 caracteres. A mesma placa no outro
 * formato (antigo ↔ Mercosul, ex.: QKF8670 × QKF8G70) NÃO é "parecida": é a mesma (`pelaPlaca`).
 */
export function placasParecidas(placaNorm: string, estoquePorPlaca: ReadonlyMap<string, VeiculoEstoqueAA>): VeiculoEstoqueAA[] {
  if (placaNorm.length !== 7) return [];
  const outra = placaOutroFormato(placaNorm);
  const out: VeiculoEstoqueAA[] = [];
  for (const [p, v] of estoquePorPlaca) {
    if (p.length !== 7 || p === placaNorm || p === outra) continue;
    let dif = 0;
    for (let i = 0; i < 7 && dif < 2; i++) if (p[i] !== placaNorm[i]) dif++;
    if (dif === 1) out.push(v);
  }
  return out.sort((a, b) => a.placa_norm.localeCompare(b.placa_norm));
}

export type ItemDisponivelAA = {
  disponivel: VeiculoDisponivelAA;
  /** A placa está em `veiculos_atual` (qualquer Loja, qualquer Pátio, inclusive Preparação). */
  no_sistema: boolean;
  veiculo: VeiculoEstoqueAA | null;
  /** Achado no estoque pela mesma placa no outro formato (antigo ↔ Mercosul). */
  outro_formato: boolean;
  /**
   * Só para quem NÃO está no sistema: venda no NBS a partir da Data Cadastro do veículo no portal
   * (mesma regra `vendaValida`). `null` = não encontrada.
   */
  venda: VendaNbsAA | null;
  /** Só para quem NÃO está no sistema e não tem venda: placas do estoque a 1 caractere desta. */
  parecidas: VeiculoEstoqueAA[];
};

export type LinhaDisponivelAA = { status: StatusDisponivelAA; sim: ItemDisponivelAA[]; nao: ItemDisponivelAA[] };

export type VisaoDisponiveisAA = {
  /** "Anúncios" do painel do portal: placas cujo anúncio mais recente está Em oferta. `null` sem Listagem/Resultados. */
  anuncios: number | null;
  /** "Veículos Disponíveis" do painel: linhas do arquivo (sem o rodapé). */
  disponiveis: number;
  /** Rodapé "Total de veículos: N" do arquivo, para conferir a contagem. */
  total_rodape: number | null;
  /** Total da loja no portal = Anúncios + Disponíveis. `null` sem os anúncios. */
  total_portal: number | null;
  ativos: number;
  pendentes: number;
  /** Ativo primeiro, depois Pendente; "desconhecido" só se aparecer. Todas as linhas do arquivo. */
  linhas: LinhaDisponivelAA[];
  /**
   * As mesmas linhas para o quadro "está no sistema?", sem as placas cujo anúncio mais recente
   * está Em oferta (essas contam na linha Em oferta): cada placa conta uma vez só no quadro.
   */
  linhasQuadro: LinhaDisponivelAA[];
  /**
   * Vendido no NBS e ainda cadastrado no portal → excluir (vermelho). Mesma base dos cards
   * (`itensUnicosDoQuadro`): sem as placas Em oferta, cada placa uma vez — o contador da lista é
   * sempre o número "cadastrados" do card Vendidos.
   */
  vendidosCadastrados: ItemDisponivelAA[];
  /** Não está no sistema, sem venda, e há placa a 1 caractere no estoque (amarelo). Mesma base. */
  placasParecidas: ItemDisponivelAA[];
  /** Placas que estão nos Disponíveis E nos anúncios do arquivo (esperado: nenhuma Em oferta). */
  tambemNosAnuncios: string[];
};

export function cruzarDisponiveis(
  disponiveis: ReadonlyArray<VeiculoDisponivelAA>,
  estoquePorPlaca: ReadonlyMap<string, VeiculoEstoqueAA>,
  vendas: ReadonlyMap<string, VendaNbsAA>,
): LinhaDisponivelAA[] {
  const linhas = new Map<StatusDisponivelAA, LinhaDisponivelAA>(
    (["ativo", "pendente"] as const).map((s) => [s, { status: s, sim: [], nao: [] }]),
  );
  for (const d of disponiveis) {
    let linha = linhas.get(d.status);
    if (!linha) {
      linha = { status: d.status, sim: [], nao: [] };
      linhas.set(d.status, linha);
    }
    const veiculo = pelaPlaca(estoquePorPlaca, d.placa_norm);
    if (veiculo) {
      linha.sim.push({ disponivel: d, no_sistema: true, veiculo, outro_formato: veiculo.placa_norm !== d.placa_norm, venda: null, parecidas: [] });
    } else {
      const venda = d.placa_norm === "" ? null : vendaValida(vendaDaPlaca(vendas, d.placa_norm), d.data_cadastro);
      const parecidas = venda ? [] : placasParecidas(d.placa_norm, estoquePorPlaca);
      linha.nao.push({ disponivel: d, no_sistema: false, veiculo: null, outro_formato: false, venda, parecidas });
    }
  }
  return (["ativo", "pendente", "desconhecido"] as const).flatMap((s) => {
    const l = linhas.get(s);
    return l ? [l] : [];
  });
}

export function montarVisaoDisponiveis(
  disponiveis: { veiculos: ReadonlyArray<VeiculoDisponivelAA>; total_rodape: number | null },
  placas: ReadonlyArray<PlacaAA> | null,
  estoquePorPlaca: ReadonlyMap<string, VeiculoEstoqueAA>,
  vendas: ReadonlyMap<string, VendaNbsAA>,
): VisaoDisponiveisAA {
  const linhas = cruzarDisponiveis(disponiveis.veiculos, estoquePorPlaca, vendas);
  const anuncios = placas ? placas.filter((p) => p.atual.situacao === "em_oferta").length : null;
  const placasAnunciadas = new Set((placas ?? []).map((p) => p.placa_norm));
  const emOferta = new Set((placas ?? []).filter((p) => p.atual.situacao === "em_oferta").map((p) => p.placa_norm));
  const foraDaOferta = (i: ItemDisponivelAA) => !temPlaca(emOferta, i.disponivel.placa_norm);
  const linhasQuadro = linhas.map((l) => ({ ...l, sim: l.sim.filter(foraDaOferta), nao: l.nao.filter(foraDaOferta) }));
  const nao = itensUnicosDoQuadro(linhasQuadro).filter((i) => !i.no_sistema);
  return {
    anuncios,
    disponiveis: disponiveis.veiculos.length,
    total_rodape: disponiveis.total_rodape,
    total_portal: anuncios === null ? null : anuncios + disponiveis.veiculos.length,
    ativos: disponiveis.veiculos.filter((v) => v.status === "ativo").length,
    pendentes: disponiveis.veiculos.filter((v) => v.status === "pendente").length,
    linhas,
    linhasQuadro,
    vendidosCadastrados: nao.filter((i) => i.venda !== null),
    placasParecidas: nao.filter((i) => i.venda === null && i.parecidas.length > 0),
    tambemNosAnuncios: [
      ...new Set(disponiveis.veiculos.map((d) => d.placa_norm).filter((p) => temPlaca(placasAnunciadas, p))),
    ].sort(),
  };
}

/**
 * Itens das linhas do quadro com cada placa uma vez (antigo ↔ Mercosul é a mesma placa; fica a
 * primeira ocorrência). Linha sem placa fica sempre. Base única dos cards e das listas de ação.
 */
export function itensUnicosDoQuadro(linhas: ReadonlyArray<LinhaDisponivelAA>): ItemDisponivelAA[] {
  const vistas = new Set<string>();
  const out: ItemDisponivelAA[] = [];
  for (const i of linhas.flatMap((l) => [...l.sim, ...l.nao])) {
    const placa = i.disponivel.placa_norm;
    if (temPlaca(vistas, placa)) continue;
    if (placa !== "") vistas.add(placa);
    out.push(i);
  }
  return out;
}

/**
 * Vendido / Em estoque / Não encontrado dos Disponíveis pelas regras que a seção deles já usa
 * (`cruzarDisponiveis`): no sistema → Em estoque; fora dele com venda válida → Vendido (os mesmos
 * de `vendidosCadastrados`); senão → Não encontrado. Cada placa conta uma vez (antigo ↔ Mercosul é
 * a mesma placa); linha sem placa conta sozinha.
 */
export function resumoDosCadastrados(linhas: ReadonlyArray<LinhaDisponivelAA>): ResumoConferencia {
  const r: ResumoConferencia = { total: 0, vendidos: 0, em_estoque: 0, nao_encontrados: 0 };
  for (const i of itensUnicosDoQuadro(linhas)) {
    r.total++;
    if (i.no_sistema) r.em_estoque++;
    else if (i.venda) r.vendidos++;
    else r.nao_encontrados++;
  }
  return r;
}

export type ResumoTotalAA = {
  /** Soma dos dois grupos: é o que os cards mostram. */
  total: ResumoConferencia;
  /** Placas Em oferta da Listagem (o `resumo` da conferência de sempre). */
  anunciados: ResumoConferencia;
  /** Disponíveis sem anúncio Em oferta (`linhasQuadro`). */
  cadastrados: ResumoConferencia;
};

/**
 * Cards do topo com os Disponíveis (pedido do Marcos, 17/12/2026): soma os anunciados (Em oferta)
 * com os cadastrados sem anúncio. Os grupos não se cruzam: `linhasQuadro` já tira as placas Em
 * oferta. Cada grupo mantém a própria regra de classificação.
 */
export function somarResumoComDisponiveis(
  anunciados: ResumoConferencia,
  linhasQuadro: ReadonlyArray<LinhaDisponivelAA>,
): ResumoTotalAA {
  const cadastrados = resumoDosCadastrados(linhasQuadro);
  return {
    total: {
      total: anunciados.total + cadastrados.total,
      vendidos: anunciados.vendidos + cadastrados.vendidos,
      em_estoque: anunciados.em_estoque + cadastrados.em_estoque,
      nao_encontrados: anunciados.nao_encontrados + cadastrados.nao_encontrados,
    },
    anunciados,
    cadastrados,
  };
}

// ─── Visão completa (o que a tela usa) ───────────────────────────────────────

export type VisaoAA = {
  placas: PlacaAA[];
  porPlaca: Map<string, PlacaAA>;
  alertasPorPlaca: Map<string, AlertaAA[]>;
  /** A exportação só traz Em oferta (CA12): grupos de saída e "não anunciado" ficam vazios com motivo. */
  soEmOferta: boolean;
  /** Sem nenhum Suspenso nem Vendido no arquivo (L5): aviso sempre. */
  semSaidas: boolean;
  fora: ItemForaDeOferta[];
  carencia: ItemForaDeOferta[];
  vendidosAA: ItemVendidoAA[];
  naoAnunciados: ItemNaoAnunciado[];
  /** Anunciantes do arquivo sem Loja no mapa (CA30) — aviso visível. */
  anunciantesSemMapa: string[];
  /** Visão geral por placa: Situação no AA × está no sistema (qualquer Loja/Pátio). */
  presenca: LinhaPresencaAA[];
  /** Painel do portal + "Disponível (sem anúncio)". `null` sem o arquivo de Veículos Disponíveis. */
  disponiveis: VisaoDisponiveisAA | null;
};

export function montarVisaoAA(
  anuncios: ReadonlyArray<AnuncioLido>,
  meta: Pick<MetaFonteAA, "situacoes_presentes">,
  agora: Date,
  nbs: {
    estoque: ReadonlyArray<VeiculoEstoqueAA>;
    estoquePorPlaca: ReadonlyMap<string, VeiculoEstoqueAA>;
    vendas: ReadonlyMap<string, VendaNbsAA>;
  },
  params: ParametrosAA = PARAMETROS_AA,
  mapa: readonly AnuncianteMapeado[] = ANUNCIANTES_AUTO_AVALIAR,
  /**
   * Veículos Disponíveis do portal. `temAnuncios = false` quando só esse arquivo veio: o painel
   * mostra "—" em Anúncios e os grupos que dependem dos anúncios ficam vazios.
   */
  disponiveis: { veiculos: ReadonlyArray<VeiculoDisponivelAA>; total_rodape: number | null; temAnuncios: boolean } | null = null,
): VisaoAA {
  const placas = agruparPorPlaca(anuncios);
  const porPlaca = new Map(placas.map((p) => [p.placa_norm, p]));
  const alertasPorPlaca = new Map(placas.map((p) => [p.placa_norm, alertasDaPlaca(p, agora, params)]));
  const soEmOferta = exportacaoSoEmOferta(meta);
  const { fora, carencia } = soEmOferta
    ? { fora: [], carencia: [] }
    : cruzarForaDeOferta(placas, agora, nbs.estoquePorPlaca, nbs.vendas, params, mapa);
  const vendidosAA = cruzarVendidosNoAA(placas, agora, nbs.vendas, params);
  const disponiveisPorPlaca = new Map<string, VeiculoDisponivelAA>();
  for (const d of disponiveis?.veiculos ?? []) if (d.placa_norm !== "" && !disponiveisPorPlaca.has(d.placa_norm)) disponiveisPorPlaca.set(d.placa_norm, d);
  const naoAnunciadosLista = soEmOferta
    ? []
    : naoAnunciados(nbs.estoque, new Set(porPlaca.keys()), agora, COD_EMPRESA_AEROPORTO, disponiveisPorPlaca);
  const anunciantesSemMapa = [...new Set(placas.map((p) => p.atual.anunciante))].filter(
    (a) => a !== "" && mapeamentoDoAnunciante(a, mapa) === null,
  );
  return {
    placas,
    porPlaca,
    alertasPorPlaca,
    soEmOferta,
    semSaidas: exportacaoSemSaidas(meta),
    fora,
    carencia,
    vendidosAA,
    naoAnunciados: naoAnunciadosLista,
    anunciantesSemMapa,
    // Com Disponíveis, a placa que está neles e não está Em oferta conta só em "Disponível (sem
    // anúncio)": cada placa uma vez só no quadro. Sem o arquivo, o quadro é o de sempre.
    presenca: quadroPresencaNoSistema(
      disponiveis
        ? placas.filter((p) => p.atual.situacao === "em_oferta" || pelaPlaca(disponiveisPorPlaca, p.placa_norm) === null)
        : placas,
      nbs.estoquePorPlaca,
      nbs.vendas,
    ),
    disponiveis: disponiveis
      ? montarVisaoDisponiveis(disponiveis, disponiveis.temAnuncios ? placas : null, nbs.estoquePorPlaca, nbs.vendas)
      : null,
  };
}
