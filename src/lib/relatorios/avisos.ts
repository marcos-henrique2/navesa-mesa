/**
 * AVISOS POR COLUNA (PURO). Só avisam (a célula fica laranja com o motivo); nunca bloqueiam.
 * Configurados por coluna moeda na definição: "avisar se ficar abaixo de <outra coluna>"
 * (ex.: Compre já < Valor mínimo; Valor mínimo < Custo total sem Forplan).
 * Mais um aviso fixo: moeda entre 1 e 999 "parece faltar o milhar" (152 em vez de 152.000).
 */
import { CATALOGO_ESTOQUE, type VeiculoExportavel } from "@/lib/export/colunas-estoque";
import {
  colunasPreenchiveis,
  type DefinicaoRelatorio,
  type RefAviso,
} from "@/lib/relatorios/definicao";
import type { ValorCelula } from "@/lib/relatorios/celula";

const BRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });

export function rotuloRef(def: DefinicaoRelatorio, ref: RefAviso): string {
  if (ref.tipo === "catalogo") return CATALOGO_ESTOQUE.get(ref.key)?.label ?? ref.key;
  return colunasPreenchiveis(def, true).find((c) => c.id === ref.id)?.label ?? "coluna removida";
}

function valorRef(ref: RefAviso, linha: VeiculoExportavel, valor: (id: string) => ValorCelula): number | null {
  if (ref.tipo === "catalogo") {
    const v = CATALOGO_ESTOQUE.get(ref.key)?.getValor(linha);
    return typeof v === "number" ? v : null;
  }
  const v = valor(ref.id);
  return typeof v === "number" ? v : null;
}

/** coluna_id → mensagens de aviso da linha. */
export function avisosDaLinha(
  def: DefinicaoRelatorio,
  linha: VeiculoExportavel,
  valor: (colunaId: string) => ValorCelula,
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const c of colunasPreenchiveis(def)) {
    if (c.formato !== "moeda") continue;
    const v = valor(c.id);
    if (typeof v !== "number") continue;
    const msgs: string[] = [];
    if (v > 0 && v < 1000) msgs.push("Valor muito baixo: faltou o milhar? (152 → 152.000)");
    for (const a of c.avisos ?? []) {
      const r = valorRef(a.ref, linha, valor);
      if (r != null && Math.round(v * 100) < Math.round(r * 100)) {
        msgs.push(`${c.label} abaixo de ${rotuloRef(def, a.ref)} (${BRL.format(r)})`);
      }
    }
    if (msgs.length) out.set(c.id, msgs);
  }
  return out;
}
