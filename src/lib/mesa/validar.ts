/**
 * Validações da decisão por carro (arquitetura §3.3) e montagem do payload de
 * `mesa_aplicar_decisoes`. Puro: o upload e a digitação usam a MESMA função.
 *
 * Regras de faixa usam o custo real ATUAL quando o carro ainda está no estoque
 * (aviso CUSTO_MUDOU mostra os dois); sem ele, o do snapshot.
 * Comparações em centavos inteiros × percentual inteiro: exatas nas bordas.
 */

import { formatInt } from "@/lib/utils";
import { LIMITES_MESA, type LimitesMesa } from "@/lib/mesa/limites";
import type { LinhaArquivo, LinhaCasada, ValorLido } from "@/lib/mesa/parser-upload";
import { centavos, type DecisaoVigente, type ItemRodada } from "@/lib/mesa/tipos";
import { normalizarPlaca } from "@/lib/utils/placa";

export type NivelOcorrencia = "info" | "aviso" | "bloqueio";
export type NivelLinha = "bloqueio" | "aviso" | "sem_decisao" | "ok";

export type CodigoValidacao =
  | "VALOR_ILEGIVEL"
  | "NEGATIVO"
  | "PARECE_MILHAR"
  | "COMPRE_MENOR_MINIMO"
  | "MUITO_ABAIXO_CUSTO"
  | "ABAIXO_CUSTO"
  | "MUITO_ACIMA_CUSTO"
  | "ACIMA_CUSTO"
  | "MUITO_ACIMA_FIPE"
  | "ACIMA_FIPE"
  | "COMPRE_LONGE_MINIMO"
  | "SEM_CUSTO_PARA_COMPARAR"
  | "CUSTO_MUDOU"
  | "SAIU_DO_ESTOQUE"
  | "EM_RODADA_MAIS_NOVA"
  | "DUPLICADO"
  | "ID_PLACA_NAO_CONFEREM"
  | "PLACA_CONFERENCIA_DIVERGE"
  | "PLACA_CONFERENCIA_VAZIA"
  | "OBSERVACAO_LONGA"
  | "INCOMPLETO"
  | "VAZIO"
  | "DECISAO_REMOVIDA";

export type Ocorrencia = { codigo: CodigoValidacao; nivel: NivelOcorrencia; mensagem: string };

/** O que se sabe do carro HOJE (consultado em `veiculos_atual` e nas rodadas). */
export type ContextoAtual = {
  noEstoque: boolean;
  /** Custo real atual (Entrada − Valoriza); null = sem NF de entrada. */
  custoAtual: number | null;
  /** Número de uma rodada mais nova, não cancelada, com o mesmo chassi. */
  rodadaMaisNova: number | null;
};

export type EntradaValidacao = {
  item: ItemRodada;
  minimo: ValorLido;
  compre: ValorLido;
  observacao: string | null;
  vigente: DecisaoVigente | null;
  /** null = não consultado (sem as regras de estoque/custo atual). */
  contexto: ContextoAtual | null;
  duplicado?: { linhas: number[]; iguais: boolean } | null;
  conflitoIdPlaca?: boolean;
  /**
   * "Placa (conferência)" lida na linha. `undefined` = coluna ausente (sem
   * checagem); `null` = célula vazia.
   */
  placaConferencia?: string | null;
};

export type ResultadoValidacao = {
  nivel: NivelLinha;
  ocorrencias: Ocorrencia[];
  /** Valores normalizados (null = vazio ou ilegível). */
  minimo: number | null;
  compre: number | null;
  observacao: string | null;
  /** Difere da vigente (ausência de vigente ≡ tudo vazio). */
  mudou: boolean;
  /** Mínimo ou Compre por diferem da vigente (só observação não conta: o "Já subi" fica). */
  mudouValor: boolean;
};

const reais = (v: number) => formatInt(Math.round(v));
const pct = (v: number, base: number) => `${Math.round((v / base) * 100)}%`;

/** valor < pct% de base, exato em centavos. */
function abaixo(valor: number, base: number, p: number): boolean {
  return centavos(valor) * 100 < p * centavos(base);
}
function acima(valor: number, base: number, p: number): boolean {
  return centavos(valor) * 100 > p * centavos(base);
}

function numero(v: ValorLido): number | null {
  return v.tipo === "ok" ? v.valor : null;
}

function iguais(a: number | null, b: number | null): boolean {
  if (a == null || b == null) return a == null && b == null;
  return centavos(a) === centavos(b);
}

/** Valida a decisão de UM carro. */
export function validarDecisao(e: EntradaValidacao, lim: LimitesMesa = LIMITES_MESA): ResultadoValidacao {
  const oc: Ocorrencia[] = [];
  const add = (codigo: CodigoValidacao, nivel: NivelOcorrencia, mensagem: string) =>
    oc.push({ codigo, nivel, mensagem });

  const nomes = { minimo: "Mínimo", compre: "Compre por" } as const;
  for (const k of ["minimo", "compre"] as const) {
    const v = e[k];
    if (v.tipo === "ilegivel") add("VALOR_ILEGIVEL", "bloqueio", `${nomes[k]} ilegível ("${v.bruto}")`);
    if (v.tipo === "negativo") add("NEGATIVO", "bloqueio", `${nomes[k]} negativo`);
  }

  const minimo = numero(e.minimo);
  const compre = numero(e.compre);
  const observacao = e.observacao?.trim() || null;
  const vazio = e.minimo.tipo === "vazio" && e.compre.tipo === "vazio";
  const v = e.vigente;
  const tinhaVigente = v != null && (v.valor_minimo != null || v.valor_compre_por != null);

  if (observacao && observacao.length > lim.observacaoMaxChars) {
    add("OBSERVACAO_LONGA", "bloqueio", `Observação passa de ${lim.observacaoMaxChars} caracteres`);
  }
  if (e.conflitoIdPlaca) {
    add("ID_PLACA_NAO_CONFEREM", "bloqueio", "ID e placa não conferem (linha colada por cima?)");
  }
  if (e.placaConferencia !== undefined && !vazio) {
    if (e.placaConferencia == null) {
      add("PLACA_CONFERENCIA_VAZIA", "aviso", "\"Placa (conferência)\" vazia: confira se os valores são deste carro");
    } else if (normalizarPlaca(e.placaConferencia) !== normalizarPlaca(e.item.placa)) {
      add(
        "PLACA_CONFERENCIA_DIVERGE",
        "bloqueio",
        `"Placa (conferência)" diz ${e.placaConferencia}, mas a linha é de ${e.item.placa}. Ordenaram só parte das colunas? Os valores podem ser de outro carro: redigite aqui ou não aplique`,
      );
    }
  }
  if (e.duplicado) {
    const onde = `linhas ${e.duplicado.linhas.join(" e ")}`;
    if (e.duplicado.iguais) add("DUPLICADO", "aviso", `Placa aparece ${e.duplicado.linhas.length}× (${onde}) com os mesmos valores`);
    else add("DUPLICADO", "bloqueio", `Placa aparece ${e.duplicado.linhas.length}× (${onde}). Escolha o valor`);
  }

  if (vazio) {
    if (tinhaVigente) add("DECISAO_REMOVIDA", "aviso", "Decisão removida (a anterior sai da publicação)");
    else add("VAZIO", "info", "Sem decisão (não entra na publicação)");
  } else if ((minimo == null) !== (compre == null) && !oc.some((o) => o.codigo === "VALOR_ILEGIVEL" || o.codigo === "NEGATIVO")) {
    add("INCOMPLETO", "aviso", `Só ${minimo != null ? "Mínimo" : "Compre por"} preenchido: grava, mas não entra na publicação`);
  }

  for (const [k, val] of [["minimo", minimo], ["compre", compre]] as const) {
    if (val != null && val < lim.valorMinimoAbsoluto) {
      add("PARECE_MILHAR", "bloqueio", `${nomes[k]} R$ ${reais(val)}. Faltou um zero? (${reais(val)} é R$ ${reais(val * 1000)}?)`);
    }
  }
  if (minimo != null && compre != null && centavos(compre) < centavos(minimo)) {
    add("COMPRE_MENOR_MINIMO", "bloqueio", "Compre por menor que o Mínimo");
  }

  const ctx = e.contexto;
  const custoSnap = e.item.custo_real;
  const usaAtual = ctx != null && ctx.noEstoque;
  const custo = usaAtual ? ctx.custoAtual : custoSnap;

  if (!vazio) {
    if (usaAtual && ctx.custoAtual != null && custoSnap != null &&
        Math.abs(centavos(ctx.custoAtual) - centavos(custoSnap)) >= centavos(lim.custoMudouTolerancia)) {
      add("CUSTO_MUDOU", "aviso", `Custo mudou desde a geração: ${reais(custoSnap)} → ${reais(ctx.custoAtual)}`);
    }

    if (minimo != null) {
      if (custo == null || custo <= 0) {
        add("SEM_CUSTO_PARA_COMPARAR", "aviso", "Sem custo real para comparar o Mínimo");
      } else if (abaixo(minimo, custo, lim.minimoCustoBloqueioAbaixoPct)) {
        add("MUITO_ABAIXO_CUSTO", "bloqueio", `Mínimo ${pct(minimo, custo)} do custo real. Faltou um dígito?`);
      } else if (abaixo(minimo, custo, lim.minimoCustoAvisoAbaixoPct)) {
        add("ABAIXO_CUSTO", "aviso", `Mínimo ${100 - Math.round((minimo / custo) * 100)}% abaixo do custo real`);
      } else if (acima(minimo, custo, lim.minimoCustoBloqueioAcimaPct)) {
        add("MUITO_ACIMA_CUSTO", "bloqueio", `Mínimo ${pct(minimo, custo)} do custo real. Dígito a mais?`);
      } else if (acima(minimo, custo, lim.minimoCustoAvisoAcimaPct)) {
        add("ACIMA_CUSTO", "aviso", `Mínimo ${pct(minimo, custo)} do custo real`);
      }
    }

    const fipe = e.item.fipe;
    if (fipe != null && fipe > 0) {
      for (const [k, val] of [["minimo", minimo], ["compre", compre]] as const) {
        if (val == null) continue;
        if (acima(val, fipe, lim.fipeBloqueioAcimaPct)) add("MUITO_ACIMA_FIPE", "bloqueio", `${nomes[k]} ${pct(val, fipe)} da FIPE`);
        else if (acima(val, fipe, lim.fipeAvisoAcimaPct)) add("ACIMA_FIPE", "aviso", `${nomes[k]} ${pct(val, fipe)} da FIPE`);
      }
    }

    if (minimo != null && compre != null && minimo > 0 && acima(compre, minimo, lim.compreMinimoAvisoAcimaPct)) {
      add("COMPRE_LONGE_MINIMO", "aviso", `Compre por ${pct(compre, minimo)} do Mínimo`);
    }

    if (ctx && !ctx.noEstoque) add("SAIU_DO_ESTOQUE", "aviso", "Carro saiu do estoque: grava, mas não entra na publicação");
    if (ctx?.rodadaMaisNova != null) add("EM_RODADA_MAIS_NOVA", "aviso", `Carro também está na rodada mais nova R${String(ctx.rodadaMaisNova).padStart(3, "0")}`);
  }

  const nivel: NivelLinha = oc.some((o) => o.nivel === "bloqueio")
    ? "bloqueio"
    : oc.some((o) => o.nivel === "aviso")
      ? "aviso"
      : vazio
        ? "sem_decisao"
        : "ok";

  const mudouValor = !iguais(minimo, v?.valor_minimo ?? null) || !iguais(compre, v?.valor_compre_por ?? null);
  const mudou = mudouValor || (observacao ?? null) !== (v?.observacao?.trim() || null);

  return { nivel, ocorrencias: oc, minimo, compre, observacao, mudou, mudouValor };
}

// ─── Duplicados ──────────────────────────────────────────────────────────────

/** Agrupa as linhas casadas por item. */
export function agruparPorItem(casadas: readonly LinhaCasada[]): Map<number, LinhaCasada[]> {
  const m = new Map<number, LinhaCasada[]>();
  for (const l of casadas) {
    const g = m.get(l.itemId);
    if (g) g.push(l);
    else m.set(l.itemId, [l]);
  }
  return m;
}

function chaveValores(l: LinhaArquivo): string {
  const k = (v: ValorLido) => (v.tipo === "ok" || v.tipo === "negativo" ? String(centavos(v.valor)) : v.tipo === "ilegivel" ? `?${v.bruto}` : "");
  return `${k(l.minimo)}|${k(l.compre)}|${l.observacao?.trim() ?? ""}`;
}

/** Linhas do mesmo item com valores iguais? (colapsa em aviso; diferentes = bloqueio) */
export function duplicadasIguais(linhas: readonly LinhaArquivo[]): boolean {
  return new Set(linhas.map(chaveValores)).size === 1;
}

// ─── Payload ─────────────────────────────────────────────────────────────────

export type DecisaoParaGravar = {
  itemId: number;
  resultado: ResultadoValidacao;
  origem: "xlsx" | "manual";
  /** "Não aplicar esta linha": o carro mantém a decisão anterior. */
  excluida: boolean;
  custoAtual: number | null;
};

export type ItemPayloadDecisao = {
  item_id: number;
  origem: "xlsx" | "manual";
  valor_minimo: number | null;
  valor_compre_por: number | null;
  observacao: string | null;
  custo_real_no_upload: number | null;
  avisos: string[];
};

/**
 * Linhas que vão para `mesa_aplicar_decisoes`. Fora: excluídas, bloqueadas
 * (a tela não deixa confirmar com bloqueio, isto é a guarda) e "vazio sem
 * vigente" (a RPC também não gravaria nada).
 */
export function montarDecisoesPayload(linhas: readonly DecisaoParaGravar[]): ItemPayloadDecisao[] {
  return linhas
    .filter((l) => !l.excluida && l.resultado.nivel !== "bloqueio")
    .filter((l) => !(l.resultado.nivel === "sem_decisao" && !l.resultado.mudou))
    .map((l) => ({
      item_id: l.itemId,
      origem: l.origem,
      valor_minimo: l.resultado.minimo,
      valor_compre_por: l.resultado.compre,
      observacao: l.resultado.observacao,
      custo_real_no_upload: l.custoAtual,
      avisos: l.resultado.ocorrencias.filter((o) => o.nivel === "aviso").map((o) => o.codigo),
    }));
}

export type ResumoValidacao = {
  ok: number;
  avisos: number;
  bloqueios: number;
  sem_decisao: number;
  alterados: number;
  inalterados: number;
  excluidos: number;
};

export function resumirValidacao(linhas: readonly DecisaoParaGravar[]): ResumoValidacao {
  const r: ResumoValidacao = { ok: 0, avisos: 0, bloqueios: 0, sem_decisao: 0, alterados: 0, inalterados: 0, excluidos: 0 };
  for (const l of linhas) {
    if (l.excluida) {
      r.excluidos++;
      continue;
    }
    if (l.resultado.nivel === "ok") r.ok++;
    else if (l.resultado.nivel === "aviso") r.avisos++;
    else if (l.resultado.nivel === "bloqueio") r.bloqueios++;
    else r.sem_decisao++;
    if (l.resultado.mudou) r.alterados++;
    else r.inalterados++;
  }
  return r;
}
