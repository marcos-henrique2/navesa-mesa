/**
 * RENAVAM nos relatórios (066: `veiculo_renavam`, SÓ ADMIN no RLS).
 *
 * Só é buscado quando a coluna "Renavam" está marcada, em lote pelos chassis do relatório (sem
 * N+1). Qualquer falha — não admin (RLS devolve vazio), 066 ainda não aplicada, rede — vira mapa
 * vazio: a coluna sai "—" e nada quebra.
 */
import type { ColunaKey, VeiculoExportavel } from "@/lib/export/colunas-estoque";

export const COLUNA_RENAVAM: ColunaKey = "renavam";

/** Chassis por request: `.in()` vai na URL; 200 chassis de 17 letras cabem com folga. */
export const LOTE_RENAVAM = 200;

export type RenavamInfo = { renavam: string; valido: boolean };

export type LinhaVeiculoRenavam = { chassi: string; renavam: string | null; renavam_valido: boolean | null };

/** Uma consulta de lote: devolve as linhas ou erro (nunca lança). */
export type ConsultaRenavam = (chassis: string[]) => Promise<{ data: LinhaVeiculoRenavam[] | null; error: unknown }>;

export const TEXTO_RENAVAM_INVALIDO = "RENAVAM com dígito inválido no NBS";

/** Chassis distintos, não vazios, em lotes de `tamanho`. */
export function lotesDeChassis(chassis: readonly string[], tamanho = LOTE_RENAVAM): string[][] {
  const unicos = [...new Set(chassis.filter((c) => typeof c === "string" && c !== ""))];
  const out: string[][] = [];
  for (let i = 0; i < unicos.length; i += tamanho) out.push(unicos.slice(i, i + tamanho));
  return out;
}

/** Linhas de `veiculo_renavam` → mapa chassi → RENAVAM (linha sem RENAVAM fica fora). */
export function mapaRenavam(linhas: readonly LinhaVeiculoRenavam[]): Map<string, RenavamInfo> {
  const m = new Map<string, RenavamInfo>();
  for (const l of linhas) {
    const r = l.renavam?.trim();
    if (!l.chassi || !r) continue;
    m.set(l.chassi, { renavam: r, valido: l.renavam_valido !== false });
  }
  return m;
}

/** Busca em lote (lotes em paralelo). Lote com erro é ignorado; erro geral = mapa vazio. */
export async function buscarRenavams(chassis: readonly string[], consultar: ConsultaRenavam): Promise<Map<string, RenavamInfo>> {
  const lotes = lotesDeChassis(chassis);
  if (lotes.length === 0) return new Map();
  try {
    const res = await Promise.all(lotes.map((l) => consultar(l)));
    return mapaRenavam(res.flatMap((r) => (r.error || !r.data ? [] : r.data)));
  } catch {
    return new Map();
  }
}

/** Consulta real no Supabase do navegador (RLS: só admin enxerga linhas). */
export const consultarRenavamSupabase: ConsultaRenavam = async (chassis) => {
  const { getSupabase } = await import("@/lib/data/supabase");
  const { data, error } = await getSupabase()
    .from("veiculo_renavam")
    .select("chassi,renavam,renavam_valido")
    .in("chassi", chassis);
  return { data: (data as LinhaVeiculoRenavam[] | null) ?? null, error };
};

/** Põe o RENAVAM nas linhas (chassi exato, o mesmo que o sync grava em `veiculos`). */
export function anexarRenavam<T extends VeiculoExportavel>(veiculos: readonly T[], mapa: ReadonlyMap<string, RenavamInfo>): T[] {
  if (mapa.size === 0) return [...veiculos];
  return veiculos.map((v) => {
    const r = mapa.get(v.chassi);
    return r ? { ...v, renavam: r.renavam, renavam_valido: r.valido } : v;
  });
}
