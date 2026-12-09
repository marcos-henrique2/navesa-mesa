/**
 * Conferência da rodada contra o `VeiculosEmOferta.xls` do Auto Avaliar
 * (arquitetura §4.2). Puro: casa por placa normalizada e classifica.
 *
 *  - ok                 publicado ("Já subi") e os dois valores iguais AO CENTAVO;
 *  - divergente         está no AA com valor diferente do decidido;
 *  - nao_esta_no_aa     marcado "Já subi", mas ausente do arquivo;
 *  - no_aa_sem_ja_subi  está no AA com o valor decidido, mas não foi marcado;
 *  - sem_decisao        sem decisão completa vigente.
 * Decisão completa ainda não publicada e ausente do AA não é conferida (fica
 * em `pendentes`): ainda está na fila de publicação.
 */

import { normalizarPlaca } from "@/lib/utils/placa";
import { centavos, type DecisaoVigente, type ItemRodada } from "@/lib/mesa/tipos";

export type StatusConferenciaMesa = "ok" | "divergente" | "nao_esta_no_aa" | "no_aa_sem_ja_subi" | "sem_decisao";

export type LinhaAAConferencia = {
  placa_norm: string;
  valor_minimo: number | null;
  valor_compre_por: number | null;
};

export type ItemConferido = {
  item_id: number;
  decisao_id: number | null;
  aa_valor_minimo: number | null;
  aa_valor_compre_por: number | null;
  status: StatusConferenciaMesa;
};

export type ResultadoConferenciaMesa = {
  itens: ItemConferido[];
  resumo: Record<StatusConferenciaMesa, number> & { pendentes: number; linhas_aa_casadas: number };
};

function igual(a: number | null, b: number | null): boolean {
  if (a == null || b == null) return a == null && b == null;
  return centavos(a) === centavos(b);
}

export const STATUS_DIVERGENCIA: ReadonlySet<StatusConferenciaMesa> = new Set([
  "divergente",
  "nao_esta_no_aa",
  "no_aa_sem_ja_subi",
]);

export function conferirMesa(
  linhasAA: readonly LinhaAAConferencia[],
  itens: readonly ItemRodada[],
  vigentes: ReadonlyMap<number, DecisaoVigente>,
): ResultadoConferenciaMesa {
  const aa = new Map<string, LinhaAAConferencia>();
  for (const l of linhasAA) if (l.placa_norm && !aa.has(l.placa_norm)) aa.set(l.placa_norm, l);

  const out: ItemConferido[] = [];
  let pendentes = 0;
  let casadas = 0;

  for (const item of [...itens].sort((a, b) => a.ordem - b.ordem)) {
    const noAA = aa.get(normalizarPlaca(item.placa)) ?? null;
    if (noAA) casadas++;
    const d = vigentes.get(item.id) ?? null;
    const completa = d != null && d.valor_minimo != null && d.valor_compre_por != null;
    const base = {
      item_id: item.id,
      decisao_id: d?.id ?? null,
      aa_valor_minimo: noAA?.valor_minimo ?? null,
      aa_valor_compre_por: noAA?.valor_compre_por ?? null,
    };

    if (!completa) {
      out.push({ ...base, status: "sem_decisao" });
      continue;
    }
    const publicado = d.publicado_em != null;
    if (!noAA) {
      if (publicado) out.push({ ...base, status: "nao_esta_no_aa" });
      else pendentes++;
      continue;
    }
    const bate = igual(d.valor_minimo, noAA.valor_minimo) && igual(d.valor_compre_por, noAA.valor_compre_por);
    out.push({ ...base, status: !bate ? "divergente" : publicado ? "ok" : "no_aa_sem_ja_subi" });
  }

  const resumo = {
    ok: 0,
    divergente: 0,
    nao_esta_no_aa: 0,
    no_aa_sem_ja_subi: 0,
    sem_decisao: 0,
    pendentes,
    linhas_aa_casadas: casadas,
  };
  for (const i of out) resumo[i.status]++;
  return { itens: out, resumo };
}
