/**
 * Descrição legível dos filtros da tela de Estoque, para o modal "Relatório da
 * mesa", para a linha de meta do XLSX e para `mesa_rodada.filtros`.
 */

import type { FiltrosEstoque } from "@/lib/inventory/filtros-estoque";
import type { FiltrosRodada } from "@/lib/mesa/tipos";

export type StatusFiltroEstoque = "all" | "real" | "prep";

export type DescricaoFiltrosEntrada = {
  filtros: FiltrosEstoque;
  status: StatusFiltroEstoque;
  /** Nome da loja filtrada (null = todas). */
  lojaNome: string | null;
  prioridadeFord: boolean;
};

const ROTULO_STATUS: Record<Exclude<StatusFiltroEstoque, "all">, string> = {
  real: "Só estoque real",
  prep: "Só preparação",
};

function faixa(min: number | null | undefined, max: number | null | undefined, fmt: (n: number) => string = String): string | null {
  if (min == null && max == null) return null;
  return `${min != null ? fmt(min) : "—"} a ${max != null ? fmt(max) : "—"}`;
}

const reais = (n: number) => `R$ ${n.toLocaleString("pt-BR")}`;
const dataBR = (iso: string) => iso.split("-").reverse().join("/");

/** Filtros aplicados, na ordem do modal. Loja e Pátio ficam em campos próprios. */
export function descreverFiltros(e: DescricaoFiltrosEntrada): FiltrosRodada {
  const f = e.filtros;
  const extras: { rotulo: string; valor: string }[] = [];
  const push = (rotulo: string, valor: string | null | undefined) => {
    if (valor) extras.push({ rotulo, valor });
  };
  if (e.status !== "all") push("Status", ROTULO_STATUS[e.status]);
  if (e.prioridadeFord) push("Prioridade", "Ford");
  push("Marca", f.marcas?.join(", "));
  push("Situação", f.situacoes?.join(", "));
  push("Cor", f.cores?.join(", "));
  push("Combustível", f.combustiveis?.join(", "));
  push("Classe", f.classe ?? null);
  push("FIPE", f.fipe ?? null);
  push("Cautelar", f.cautelar ?? null);
  push("Flag", f.flag ?? null);
  push("Em repasse", f.repasse ?? null);
  push("Reservado", f.reservado ?? null);
  push("Consignado", f.consignado === "sim" ? "Só consignados" : f.consignado === "nao" ? "Sem consignados" : null);
  push("Dias parado", faixa(f.diasMin, f.diasMax));
  push("Ano", faixa(f.anoMin, f.anoMax));
  push("KM", faixa(f.kmMin, f.kmMax, (n) => n.toLocaleString("pt-BR")));
  push("Preço", faixa(f.precoMin, f.precoMax, reais));
  push("Idade", faixa(f.idadeMin, f.idadeMax));
  push("Margem", faixa(f.margemMin, f.margemMax, reais));
  if (f.dataEntradaDe || f.dataEntradaAte) {
    push("Entrada", `${f.dataEntradaDe ? dataBR(f.dataEntradaDe) : "—"} a ${f.dataEntradaAte ? dataBR(f.dataEntradaAte) : "—"}`);
  }
  push("Busca", f.busca?.trim() || null);

  return {
    versao: 1,
    loja: e.lojaNome,
    patio: f.patios?.length ? f.patios.join(", ") : null,
    extras,
    tela: { status: e.status, prioridadeFord: e.prioridadeFord, ...f },
  };
}
