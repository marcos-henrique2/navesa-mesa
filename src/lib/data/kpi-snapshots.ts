"use client";

import { getSupabase } from "./supabase";

/**
 * Foto diária dos KPIs (tabela `kpi_snapshots`). A tela /historico foi removida
 * em 07/12/2026 (sem uso desde 11/08); só sobra a escrita usada pela migração
 * localStorage → Supabase (`migracao.ts`). A tabela NÃO foi dropada.
 */
export type Snapshot = {
  /** ID = data YYYY-MM-DD (dedup por dia). */
  id: string;
  capturadoEm: string; // ISO completo
  vendas: {
    qt: number;
    faturamento: number;
    custo: number;
    margem: number;
    margemPct: number;
    ganhosIndiretos: number;
    margemSemBonus: number;
    periodoInicio: string | null;
    periodoFim: string | null;
  } | null;
  estoque: {
    totalCarros: number;
    custoTotal: number;
    disponivelQt: number;
    disponivelCusto: number;
    preparacaoQt: number;
    preparacaoCusto: number;
    parados180Qt: number;
    parados180Custo: number;
  } | null;
};


type SnapshotRow = {
  id: string;
  capturado_em: string;
  vendas_qt: number | null;
  vendas_faturamento: number | null;
  vendas_custo: number | null;
  vendas_margem: number | null;
  vendas_margem_pct: number | null;
  vendas_ganhos_indiretos: number | null;
  vendas_margem_sem_bonus: number | null;
  vendas_periodo_inicio: string | null;
  vendas_periodo_fim: string | null;
  estoque_total_carros: number | null;
  estoque_custo_total: number | null;
  estoque_disponivel_qt: number | null;
  estoque_disponivel_custo: number | null;
  estoque_preparacao_qt: number | null;
  estoque_preparacao_custo: number | null;
  estoque_parados180_qt: number | null;
  estoque_parados180_custo: number | null;
};

function toRow(s: Snapshot): SnapshotRow {
  return {
    id: s.id,
    capturado_em: s.capturadoEm,
    vendas_qt: s.vendas?.qt ?? null,
    vendas_faturamento: s.vendas?.faturamento ?? null,
    vendas_custo: s.vendas?.custo ?? null,
    vendas_margem: s.vendas?.margem ?? null,
    vendas_margem_pct: s.vendas?.margemPct ?? null,
    vendas_ganhos_indiretos: s.vendas?.ganhosIndiretos ?? null,
    vendas_margem_sem_bonus: s.vendas?.margemSemBonus ?? null,
    vendas_periodo_inicio: s.vendas?.periodoInicio ?? null,
    vendas_periodo_fim: s.vendas?.periodoFim ?? null,
    estoque_total_carros: s.estoque?.totalCarros ?? null,
    estoque_custo_total: s.estoque?.custoTotal ?? null,
    estoque_disponivel_qt: s.estoque?.disponivelQt ?? null,
    estoque_disponivel_custo: s.estoque?.disponivelCusto ?? null,
    estoque_preparacao_qt: s.estoque?.preparacaoQt ?? null,
    estoque_preparacao_custo: s.estoque?.preparacaoCusto ?? null,
    estoque_parados180_qt: s.estoque?.parados180Qt ?? null,
    estoque_parados180_custo: s.estoque?.parados180Custo ?? null,
  };
}

export async function upsertKpiSnapshot(snap: Snapshot): Promise<void> {
  const sb = getSupabase();
  const { error } = await sb.from("kpi_snapshots").upsert(toRow(snap), { onConflict: "id" });
  if (error) throw new Error(`upsertKpiSnapshot: ${error.message}`);
}

export async function contarKpiSnapshots(): Promise<number> {
  const sb = getSupabase();
  const { count, error } = await sb.from("kpi_snapshots").select("*", { count: "exact", head: true });
  if (error) throw new Error(`contarKpiSnapshots: ${error.message}`);
  return count ?? 0;
}
