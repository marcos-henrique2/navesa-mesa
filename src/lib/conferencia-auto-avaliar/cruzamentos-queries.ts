"use client";

/**
 * I/O dos cruzamentos NOVOS da Conferência (Story 2.3a: CA27, CA28, CA31, CA32). 100% leitura —
 * só `select` em `veiculos_atual`, `estoque_snapshots` e `vendas`. A regra fica no núcleo puro
 * (`anuncios.ts`); `queries.ts` (classificação antiga) não muda.
 */

import { chunk, getSupabase, selectAll } from "@/lib/data/supabase";
import { normalizarPlaca, placaOutroFormato } from "@/lib/utils/placa";
import type { VeiculoEstoqueAA, VendaNbsAA } from "@/lib/conferencia-auto-avaliar/anuncios";

type VeiculoRow = {
  snapshot_id: number | null;
  placa: string | null;
  cod_empresa: number;
  patio: string | null;
  data_entrada: string | null;
  marca: string | null;
  modelo: string | null;
  ano_modelo: number | null;
};

export type VendaRow = { placa: string | null; data_venda: string | null };

export type DadosNbsAA = {
  /** Estoque atual inteiro (todas as Lojas) — CA32 filtra a Loja Aeroporto no núcleo. */
  estoque: VeiculoEstoqueAA[];
  estoquePorPlaca: Map<string, VeiculoEstoqueAA>;
  /** Venda mais recente por placa, para as placas das exportações. */
  vendas: Map<string, VendaNbsAA>;
  /** Quando o estoque atual chegou ao sistema (CA31). ISO ou null. */
  estoqueDe: string | null;
};

/**
 * Lote de placas por consulta de vendas (L4 da QA): 200 variantes ≈ 50 placas (com/sem hífen × antigo/Mercosul), bem abaixo do teto
 * de 1.000 linhas por resposta do PostgREST mesmo com várias vendas por placa.
 */
export const LOTE_VENDAS = 200;
export const TETO_RESPOSTA = 1000;

/** A placa com e sem hífen, nos dois formatos (antigo ↔ Mercosul): a venda pode estar gravada em qualquer um. */
export function variantes(norm: string): string[] {
  if (norm.length !== 7) return [norm];
  const formas = [norm, placaOutroFormato(norm)].filter((p): p is string => p !== null);
  return formas.flatMap((p) => [p, `${p.slice(0, 3)}-${p.slice(3)}`]);
}

/**
 * Soma um lote de vendas ao mapa (venda mais recente por placa). Lote no teto de linhas pode ter
 * vindo cortado: lança em vez de concluir com venda faltando.
 */
export function acumularLoteVendas(map: Map<string, VendaNbsAA>, linhas: ReadonlyArray<VendaRow>): void {
  if (linhas.length >= TETO_RESPOSTA) {
    throw new Error("Consulta de vendas veio no limite de linhas; o cruzamento foi interrompido para não ficar incompleto.");
  }
  for (const v of linhas) {
    const norm = normalizarPlaca(v.placa);
    if (!norm) continue;
    const dia = v.data_venda ? v.data_venda.slice(0, 10) : null;
    const atual = map.get(norm);
    if (!atual || (dia !== null && (atual.data_venda === null || dia > atual.data_venda))) map.set(norm, { data_venda: dia });
  }
}

async function carregarVendas(placasNorm: ReadonlyArray<string>): Promise<Map<string, VendaNbsAA>> {
  const map = new Map<string, VendaNbsAA>();
  const todas = [...new Set(placasNorm.flatMap(variantes))];
  const sb = getSupabase();
  for (const lote of chunk(todas, LOTE_VENDAS)) {
    const { data, error } = await sb.from("vendas").select("placa, data_venda").in("placa", lote);
    if (error) throw new Error(`Falha ao cruzar vendas por placa: ${error.message}`);
    acumularLoteVendas(map, (data ?? []) as VendaRow[]);
  }
  return map;
}

export async function carregarDadosNbsAA(placasNorm: ReadonlyArray<string>): Promise<DadosNbsAA> {
  const sb = getSupabase();
  const [linhas, vendas] = await Promise.all([
    selectAll<VeiculoRow>(sb, "veiculos_atual", { orderBy: "id" }),
    carregarVendas(placasNorm),
  ]);
  const estoque: VeiculoEstoqueAA[] = linhas.map((v) => ({
    placa_norm: normalizarPlaca(v.placa),
    placa_raw: v.placa ?? "",
    cod_empresa: v.cod_empresa,
    patio: v.patio,
    data_entrada: v.data_entrada,
    marca: v.marca,
    modelo: v.modelo,
    ano_modelo: v.ano_modelo,
  }));
  const estoquePorPlaca = new Map<string, VeiculoEstoqueAA>();
  for (const v of estoque) if (v.placa_norm && !estoquePorPlaca.has(v.placa_norm)) estoquePorPlaca.set(v.placa_norm, v);

  let estoqueDe: string | null = null;
  const snapshotId = linhas.find((l) => l.snapshot_id !== null)?.snapshot_id ?? null;
  if (snapshotId !== null) {
    const { data, error } = await sb
      .from("estoque_snapshots")
      .select("data_upload, data_geracao")
      .eq("id", snapshotId)
      .maybeSingle();
    if (error) throw new Error(`Falha ao ler a data do estoque: ${error.message}`);
    const s = data as { data_upload: string | null; data_geracao: string | null } | null;
    estoqueDe = s?.data_upload ?? s?.data_geracao ?? null;
  }
  return { estoque, estoquePorPlaca, vendas, estoqueDe };
}
