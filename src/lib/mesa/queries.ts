"use client";

/**
 * I/O da Mesa de precificação (Supabase). Toda escrita passa pelas RPCs da 057
 * (SECURITY INVOKER, uma transação). Nada aqui grava em `repasses`: o repasse
 * ativo só é LIDO, por chassi, para o texto do anúncio.
 */

import { chunk, getSupabase } from "@/lib/data/supabase";
import { paginar } from "@/lib/mesa/paginar";
import { centavos } from "@/lib/mesa/tipos";
import { calcularCustoReal } from "@/lib/export/custo-real";
import type { RelatorioDef } from "@/lib/export/relatorio/tipos";
import { rowToRepasse, type RepasseRow } from "@/lib/repasses/queries";
import type { Repasse } from "@/lib/repasses/types";
import type { ItemConferido, StatusConferenciaMesa } from "@/lib/mesa/conferir";
import type { ContextoAtual, ItemPayloadDecisao } from "@/lib/mesa/validar";
import type {
  DecisaoVigente,
  FiltrosRodada,
  ItemRodada,
  ItemRodadaNovo,
  RodadaResumo,
  StatusRodada,
} from "@/lib/mesa/tipos";

/** NUMERIC do PostgREST pode vir string. */
function num(v: unknown): number | null {
  if (v == null) return null;
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
}

function int(v: unknown): number {
  return num(v) ?? 0;
}

function falha(contexto: string, error: { message: string } | null): never {
  throw new Error(`${contexto}: ${error?.message ?? "erro desconhecido"}`);
}

// ─── Rodadas ─────────────────────────────────────────────────────────────────

function rowToResumo(r: Record<string, unknown>): RodadaResumo {
  return {
    id: String(r.id),
    numero: int(r.numero),
    criado_em: String(r.criado_em),
    filtros: (r.filtros as FiltrosRodada | null) ?? null,
    total_itens: int(r.total_itens),
    cancelada_em: (r.cancelada_em as string | null) ?? null,
    uploads: int(r.uploads),
    ultimo_upload_em: (r.ultimo_upload_em as string | null) ?? null,
    decididos: int(r.decididos),
    incompletos: int(r.incompletos),
    publicados: int(r.publicados),
    pendentes_publicacao: int(r.pendentes_publicacao),
    ultima_conferencia_id: num(r.ultima_conferencia_id),
    ultima_conferencia_em: (r.ultima_conferencia_em as string | null) ?? null,
    divergencias_total: int(r.divergencias_total),
    divergencias_abertas: int(r.divergencias_abertas),
    status: r.status as StatusRodada,
    pode_excluir: r.pode_excluir === true,
  };
}

export async function listarRodadas(limite = 200): Promise<RodadaResumo[]> {
  const { data, error } = await getSupabase()
    .from("mesa_rodada_resumo")
    .select("*")
    .order("criado_em", { ascending: false })
    .limit(limite);
  if (error) falha("Falha ao listar rodadas", error);
  return (data ?? []).map((r) => rowToResumo(r as Record<string, unknown>));
}

export type RodadaCompleta = { resumo: RodadaResumo; relatorioDef: RelatorioDef };

export async function carregarRodada(numero: number): Promise<RodadaCompleta | null> {
  const sb = getSupabase();
  const { data, error } = await sb.from("mesa_rodada_resumo").select("*").eq("numero", numero).maybeSingle();
  if (error) falha("Falha ao carregar a rodada", error);
  if (!data) return null;
  const resumo = rowToResumo(data as Record<string, unknown>);
  const { data: def, error: e2 } = await sb.from("mesa_rodada").select("relatorio_def").eq("id", resumo.id).single();
  if (e2) falha("Falha ao carregar a rodada", e2);
  return { resumo, relatorioDef: (def as { relatorio_def: RelatorioDef }).relatorio_def };
}

export type PayloadCriarRodada = {
  chave_idempotencia: string;
  filtros: FiltrosRodada;
  relatorio_def: RelatorioDef;
  formato_arquivo: number;
  itens: ItemRodadaNovo[];
};

export type RodadaCriada = {
  rodada_id: string;
  numero: number;
  criada: boolean;
  itens: { id: number; ordem: number; chassi: string }[];
};

export async function criarRodada(p: PayloadCriarRodada): Promise<RodadaCriada> {
  const { data, error } = await getSupabase().rpc("mesa_criar_rodada", { p });
  if (error) falha("Não consegui criar a rodada", error);
  const r = data as { rodada_id: string; numero: number | string; criada: boolean; itens: { id: number | string; ordem: number; chassi: string }[] };
  return {
    rodada_id: r.rodada_id,
    numero: int(r.numero),
    criada: r.criada,
    itens: r.itens.map((i) => ({ id: int(i.id), ordem: i.ordem, chassi: i.chassi })),
  };
}

export async function cancelarRodada(rodadaId: string, motivo: string | null): Promise<void> {
  const { error } = await getSupabase().rpc("mesa_cancelar_rodada", { p_rodada_id: rodadaId, p_motivo: motivo });
  if (error) falha("Não consegui cancelar a rodada", error);
}

export async function excluirRodada(rodadaId: string): Promise<void> {
  const { error } = await getSupabase().rpc("mesa_excluir_rodada", { p_rodada_id: rodadaId });
  if (error) falha("Não consegui excluir a rodada", error);
}

// ─── Itens e decisões ────────────────────────────────────────────────────────

const COLUNAS_ITEM =
  "id, ordem, chassi, placa, cod_empresa, loja_nome, patio, marca, modelo, ano_fabricacao, ano_modelo, km, cor, dias_patio, custo_entrada, valoriza, custo_real, fipe, preco_venda";

function rowToItem(r: Record<string, unknown>): ItemRodada {
  return {
    id: int(r.id),
    ordem: int(r.ordem),
    chassi: String(r.chassi),
    placa: String(r.placa),
    cod_empresa: num(r.cod_empresa),
    loja_nome: (r.loja_nome as string | null) ?? null,
    patio: (r.patio as string | null) ?? null,
    marca: (r.marca as string | null) ?? null,
    modelo: (r.modelo as string | null) ?? null,
    ano_fabricacao: num(r.ano_fabricacao),
    ano_modelo: num(r.ano_modelo),
    km: num(r.km),
    cor: (r.cor as string | null) ?? null,
    dias_patio: num(r.dias_patio),
    custo_entrada: num(r.custo_entrada),
    valoriza: num(r.valoriza),
    custo_real: num(r.custo_real),
    fipe: num(r.fipe),
    preco_venda: num(r.preco_venda),
  };
}

export async function carregarItens(rodadaId: string): Promise<ItemRodada[]> {
  const sb = getSupabase();
  const rows = await paginar<Record<string, unknown>>(
    (de, ate) =>
      sb.from("mesa_rodada_item").select(COLUNAS_ITEM).eq("rodada_id", rodadaId)
        .order("ordem", { ascending: true }).order("id", { ascending: true }).range(de, ate),
    "Falha ao carregar os carros da rodada",
  );
  return rows.map(rowToItem);
}

function rowToDecisao(r: Record<string, unknown>): DecisaoVigente {
  return {
    id: int(r.id),
    item_id: int(r.item_id),
    valor_minimo: num(r.valor_minimo),
    valor_compre_por: num(r.valor_compre_por),
    observacao: (r.observacao as string | null) ?? null,
    origem: r.origem === "manual" ? "manual" : "xlsx",
    publicado_em: (r.publicado_em as string | null) ?? null,
    criado_em: String(r.criado_em),
  };
}

export async function carregarVigentes(rodadaId: string): Promise<Map<number, DecisaoVigente>> {
  const sb = getSupabase();
  const rows = await paginar<Record<string, unknown>>(
    (de, ate) =>
      sb.from("mesa_decisao_vigente")
        .select("id, item_id, valor_minimo, valor_compre_por, observacao, origem, publicado_em, criado_em")
        .eq("rodada_id", rodadaId).order("id", { ascending: true }).range(de, ate),
    "Falha ao carregar as decisões",
  );
  const m = new Map<number, DecisaoVigente>();
  for (const r of rows) {
    const d = rowToDecisao(r);
    m.set(d.item_id, d);
  }
  return m;
}

/**
 * Itens com uma versão ANTERIOR marcada "Já subi" cujos VALORES diferem da
 * vigente ("valor mudou: subir de novo"). Versão antiga que só difere na
 * observação não conta: o portal continua com o valor certo.
 */
export async function itensComPublicacaoAnterior(
  rodadaId: string,
  vigentes: ReadonlyMap<number, DecisaoVigente>,
): Promise<Set<number>> {
  const sb = getSupabase();
  const rows = await paginar<Record<string, unknown>>(
    (de, ate) =>
      sb.from("mesa_decisao").select("id, item_id, valor_minimo, valor_compre_por")
        .eq("rodada_id", rodadaId).eq("vigente", false).not("publicado_em", "is", null)
        .order("id", { ascending: true }).range(de, ate),
    "Falha ao carregar o histórico de publicação",
  );
  const out = new Set<number>();
  for (const r of rows) {
    const itemId = int(r.item_id);
    const v = vigentes.get(itemId);
    if (!v) continue;
    const igual = (a: number | null, b: number | null) => (a == null || b == null ? a === b : centavos(a) === centavos(b));
    if (!igual(num(r.valor_minimo), v.valor_minimo) || !igual(num(r.valor_compre_por), v.valor_compre_por)) out.add(itemId);
  }
  return out;
}

export type UltimoUpload = { criado_em: string; arquivo_sha256: string | null; origem: "xlsx" | "manual" };

export async function ultimoUpload(rodadaId: string): Promise<UltimoUpload | null> {
  const { data, error } = await getSupabase()
    .from("mesa_upload")
    .select("criado_em, arquivo_sha256, origem")
    .eq("rodada_id", rodadaId)
    .order("criado_em", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) falha("Falha ao carregar o último upload", error);
  return (data as UltimoUpload | null) ?? null;
}

export type PayloadAplicarDecisoes = {
  rodada_id: string;
  chave_idempotencia: string;
  origem: "xlsx" | "manual";
  arquivo_nome?: string | null;
  arquivo_sha256?: string | null;
  arquivo_bytes?: number | null;
  rodada_no_arquivo?: string | null;
  casamento: { por_id: number; por_placa: number; por_chassi: number };
  limites: Record<string, number>;
  resumo: Record<string, number>;
  decisoes: ItemPayloadDecisao[];
};

export type ResultadoAplicar = { upload_id: number; ja_aplicado: boolean; alteradas: number; inalteradas: number };

export async function aplicarDecisoes(p: PayloadAplicarDecisoes): Promise<ResultadoAplicar> {
  const { data, error } = await getSupabase().rpc("mesa_aplicar_decisoes", { p });
  if (error) falha("Não consegui gravar as decisões", error);
  const r = data as Record<string, unknown>;
  return { upload_id: int(r.upload_id), ja_aplicado: r.ja_aplicado === true, alteradas: int(r.alteradas), inalteradas: int(r.inalteradas) };
}

export async function marcarPublicado(decisaoId: number, publicado: boolean): Promise<string | null> {
  const { data, error } = await getSupabase().rpc("mesa_marcar_publicado", { p_decisao_id: decisaoId, p_publicado: publicado });
  if (error) falha("Não salvou", error);
  return ((data as { publicado_em: string | null }).publicado_em) ?? null;
}

// ─── Contexto atual (estoque e rodadas mais novas) ───────────────────────────

/** Custo atual, presença no estoque e rodada mais nova, por chassi. */
export async function contextoAtual(chassis: readonly string[], numeroRodada: number): Promise<Map<string, ContextoAtual>> {
  const sb = getSupabase();
  const estoque = new Map<string, number | null>();
  for (const lote of chunk([...chassis], 200)) {
    const { data, error } = await sb.from("veiculos_atual").select("chassi, valor_aquisicao, valoriza").in("chassi", lote);
    if (error) falha("Falha ao consultar o estoque atual", error);
    for (const v of data ?? []) {
      const row = v as { chassi: string; valor_aquisicao: unknown; valoriza: unknown };
      estoque.set(row.chassi.toUpperCase(), calcularCustoReal(num(row.valor_aquisicao), num(row.valoriza)));
    }
  }

  const maisNova = new Map<string, number>();
  const outras = await rodadasComChassis(chassis);
  for (const o of outras) {
    if (o.numero <= numeroRodada || o.status === "cancelada") continue;
    const atual = maisNova.get(o.chassi);
    if (atual == null || o.numero > atual) maisNova.set(o.chassi, o.numero);
  }

  const out = new Map<string, ContextoAtual>();
  for (const c of chassis) {
    const k = c.toUpperCase();
    out.set(k, {
      noEstoque: estoque.has(k),
      custoAtual: estoque.get(k) ?? null,
      rodadaMaisNova: maisNova.get(k) ?? null,
    });
  }
  return out;
}

export type ChassiEmRodada = { chassi: string; placa: string; numero: number; criado_em: string; status: StatusRodada };

/** Em que rodadas estes chassis aparecem (para "já está em outra rodada aberta"). */
export async function rodadasComChassis(chassis: readonly string[]): Promise<ChassiEmRodada[]> {
  const sb = getSupabase();
  const itens: { chassi: string; placa: string; rodada_id: string }[] = [];
  for (const lote of chunk(chassis.map((c) => c.toUpperCase()), 200)) {
    // Um chassi pode estar em muitas rodadas: 200 chassis podem passar de 1000 linhas.
    const rows = await paginar<{ chassi: string; placa: string; rodada_id: string }>(
      (de, ate) =>
        sb.from("mesa_rodada_item").select("id, chassi, placa, rodada_id").in("chassi", lote)
          .order("id", { ascending: true }).range(de, ate),
      "Falha ao consultar outras rodadas",
    );
    for (const r of rows) itens.push({ chassi: r.chassi, placa: r.placa, rodada_id: r.rodada_id });
  }
  if (itens.length === 0) return [];
  const ids = [...new Set(itens.map((i) => i.rodada_id))];
  const rodadas = new Map<string, { numero: number; criado_em: string; status: StatusRodada }>();
  for (const lote of chunk(ids, 200)) {
    const { data, error } = await sb.from("mesa_rodada_resumo").select("id, numero, criado_em, status").in("id", lote);
    if (error) falha("Falha ao consultar outras rodadas", error);
    for (const r of data ?? []) {
      const row = r as { id: string; numero: unknown; criado_em: string; status: StatusRodada };
      rodadas.set(row.id, { numero: int(row.numero), criado_em: row.criado_em, status: row.status });
    }
  }
  return itens.flatMap((i) => {
    const r = rodadas.get(i.rodada_id);
    return r ? [{ chassi: i.chassi, placa: i.placa, ...r }] : [];
  });
}

/** Chassis que ainda estão no estoque atual. */
export async function chassisNoEstoque(chassis: readonly string[]): Promise<Set<string>> {
  const sb = getSupabase();
  const out = new Set<string>();
  for (const lote of chunk([...chassis], 200)) {
    const { data, error } = await sb.from("veiculos_atual").select("chassi").in("chassi", lote);
    if (error) falha("Falha ao consultar o estoque atual", error);
    for (const v of data ?? []) out.add(String((v as { chassi: string }).chassi).toUpperCase());
  }
  return out;
}

/** Repasse ativo (marcado/subido) por chassi — só leitura, para o anúncio. */
export async function repassesAtivosPorChassi(chassis: readonly string[]): Promise<Map<string, Repasse>> {
  const sb = getSupabase();
  const out = new Map<string, Repasse>();
  for (const lote of chunk([...chassis], 200)) {
    const { data, error } = await sb.from("repasses").select("*").in("chassi", lote).in("status", ["marcado", "subido"]);
    if (error) falha("Falha ao consultar repasses", error);
    for (const r of data ?? []) {
      const rep = rowToRepasse(r as RepasseRow);
      out.set(rep.chassi.toUpperCase(), rep);
    }
  }
  return out;
}

// ─── Conferência ─────────────────────────────────────────────────────────────

export type PayloadConferencia = {
  rodada_id: string;
  arquivo_nome: string;
  arquivo_sha256: string;
  linhas_arquivo: number;
  resumo: Record<string, number>;
  itens: ItemConferido[];
};

export async function registrarConferencia(p: PayloadConferencia): Promise<{ conferencia_id: number; ja_registrada: boolean }> {
  const { data, error } = await getSupabase().rpc("mesa_registrar_conferencia", { p });
  if (error) falha("Não consegui gravar a conferência", error);
  const r = data as Record<string, unknown>;
  return { conferencia_id: int(r.conferencia_id), ja_registrada: r.ja_registrada === true };
}

export type ConferenciaGravada = {
  id: number;
  arquivo_nome: string | null;
  criado_em: string;
  itens: (ItemConferido & { id: number; explicacao: string | null; explicado_em: string | null })[];
};

export async function carregarConferencia(conferenciaId: number): Promise<ConferenciaGravada | null> {
  const sb = getSupabase();
  const { data: c, error } = await sb
    .from("mesa_conferencia")
    .select("id, arquivo_nome, criado_em")
    .eq("id", conferenciaId)
    .maybeSingle();
  if (error) falha("Falha ao carregar a conferência", error);
  if (!c) return null;
  const itens = await paginar<Record<string, unknown>>(
    (de, ate) =>
      sb.from("mesa_conferencia_item")
        .select("id, item_id, decisao_id, aa_valor_minimo, aa_valor_compre_por, status, explicacao, explicado_em")
        .eq("conferencia_id", conferenciaId).order("id", { ascending: true }).range(de, ate),
    "Falha ao carregar a conferência",
  );
  const cab = c as { id: unknown; arquivo_nome: string | null; criado_em: string };
  return {
    id: int(cab.id),
    arquivo_nome: cab.arquivo_nome,
    criado_em: cab.criado_em,
    itens: itens.map((r) => {
      return {
        id: int(r.id),
        item_id: int(r.item_id),
        decisao_id: num(r.decisao_id),
        aa_valor_minimo: num(r.aa_valor_minimo),
        aa_valor_compre_por: num(r.aa_valor_compre_por),
        status: r.status as StatusConferenciaMesa,
        explicacao: (r.explicacao as string | null) ?? null,
        explicado_em: (r.explicado_em as string | null) ?? null,
      };
    }),
  };
}

export async function explicarDivergencia(confItemId: number, texto: string | null): Promise<void> {
  const { error } = await getSupabase().rpc("mesa_explicar_divergencia", { p_conf_item_id: confItemId, p_texto: texto });
  if (error) falha("Não salvou a explicação", error);
}
