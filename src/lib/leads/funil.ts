/**
 * Funil de Leads (repaginada) — PURO, testável.
 *
 * Etapas em ordem: Novos → Contatados → Responderam → Negociando → Fecharam, e Perdidos à
 * parte (não é etapa do caminho). Cada etapa mostra quantos leads estão NELA hoje
 * (`status_relacionamento`), a mesma contagem de `contarComStatusRelacionamento`.
 *
 * Taxa de passagem entre etapas: dos leads que chegaram na etapa anterior (estão nela ou em
 * qualquer etapa depois dela), quantos % chegaram nesta. Perdidos não entram na conta, porque
 * o status não diz em que etapa o lead foi perdido.
 */

import {
  contarComStatusRelacionamento,
  type Lead,
  type StatusRelacionamento,
} from "@/lib/leads/leads";

export const ETAPAS_FUNIL = ["novo", "contatado", "respondeu", "negociando", "fechou"] as const satisfies ReadonlyArray<StatusRelacionamento>;

/** Rótulo no plural, como no funil e nos chips de filtro. */
export const ROTULO_FUNIL: Record<StatusRelacionamento, string> = {
  novo: "Novos",
  contatado: "Contatados",
  respondeu: "Responderam",
  negociando: "Negociando",
  fechou: "Fecharam",
  perdido: "Perdidos",
};

export type EtapaFunil = {
  status: StatusRelacionamento;
  rotulo: string;
  /** Leads com esse status hoje. */
  total: number;
  /** % (inteiro) dos que chegaram na etapa anterior; `null` na 1ª etapa e quando a anterior tem 0. */
  taxaPassagem: number | null;
  /** Rótulo da etapa anterior (para o "dos que chegaram em …"); `null` na 1ª. */
  etapaAnterior: string | null;
  /** 0–1: largura da barrinha, relativa à maior etapa (incluindo Perdidos). */
  proporcao: number;
};

export type FunilLeads = { etapas: EtapaFunil[]; perdidos: EtapaFunil; total: number };

export function montarFunilLeads(lista: ReadonlyArray<Pick<Lead, "status_relacionamento">>): FunilLeads {
  const cont = contarComStatusRelacionamento(lista);
  const maior = Math.max(0, ...Object.values(cont));
  const prop = (n: number) => (maior > 0 ? n / maior : 0);

  // Chegaram na etapa i = estão nela ou em qualquer etapa depois.
  const chegaram = ETAPAS_FUNIL.map((_, i) => ETAPAS_FUNIL.slice(i).reduce((s, st) => s + cont[st], 0));

  const etapas: EtapaFunil[] = ETAPAS_FUNIL.map((status, i) => ({
    status,
    rotulo: ROTULO_FUNIL[status],
    total: cont[status],
    taxaPassagem: i === 0 || chegaram[i - 1] === 0 ? null : Math.round((chegaram[i] / chegaram[i - 1]) * 100),
    etapaAnterior: i === 0 ? null : ROTULO_FUNIL[ETAPAS_FUNIL[i - 1]],
    proporcao: prop(cont[status]),
  }));

  return {
    etapas,
    perdidos: {
      status: "perdido",
      rotulo: ROTULO_FUNIL.perdido,
      total: cont.perdido,
      taxaPassagem: null,
      etapaAnterior: null,
      proporcao: prop(cont.perdido),
    },
    total: lista.length,
  };
}

/** Clicar na etapa já filtrada volta para "Todos"; em outra, filtra por ela. */
export function alternarFiltroEtapa<T extends string>(atual: T | "todos", clicada: T): T | "todos" {
  return atual === clicada ? "todos" : clicada;
}
