/**
 * Linhas de um relatório salvo (PURO): o carro do estoque enriquecido com o que as colunas do
 * catálogo precisam (nome da loja, FIPE, FIPE confirmada, avaliação AA vigente).
 */
import { ehFipeDigitada, ehFipeManual, isFipeConfirmado, type BatchResult } from "@/lib/fipe/batch-tipos";
import { normalizarIdentificador, normalizarPlaca } from "@/lib/utils/placa";
import type { VeiculoParsed } from "@/lib/parsers/tipos-nbs";
import type { VeiculoExportavel } from "@/lib/export/colunas-estoque";
import type { AvaliacaoAA } from "@/lib/aa/custo-aa";
import type { RenavamInfo } from "@/lib/relatorios/renavam";

/** chassi normalizado → preço FIPE, só itens `isFipeConfirmado`. */
export function mapaFipeConfirmada(batch: BatchResult | null | undefined): Map<string, number> {
  const m = new Map<string, number>();
  for (const item of Object.values(batch?.items ?? {})) {
    if (isFipeConfirmado(item)) m.set(normalizarIdentificador(item.chassi), item.precoFipe);
  }
  return m;
}

/** chassi normalizado → preço FIPE com o critério antigo da coluna `fipe` (plausibilidade). */
export function mapaFipeAntiga(batch: BatchResult | null | undefined): Map<string, number> {
  const m = new Map<string, number>();
  for (const item of Object.values(batch?.items ?? {})) {
    if (item.plausibilidadeVerificada === true) m.set(normalizarIdentificador(item.chassi), item.precoFipe);
  }
  return m;
}

export type ApoioLinhas = {
  nomeLoja: (cod: number) => string | null;
  fipe: ReadonlyMap<string, number>;
  fipeConfirmada: ReadonlyMap<string, number>;
  /** placa normalizada → avaliação vigente (view aa_avaliacao_vigente). */
  aaPorPlaca: ReadonlyMap<string, AvaliacaoAA>;
  /** chassi (exato) → RENAVAM; só vem com a coluna Renavam no relatório e para admin (066). */
  renavam?: ReadonlyMap<string, RenavamInfo>;
};

export function montarLinha(v: VeiculoParsed, a: ApoioLinhas): VeiculoExportavel {
  const ch = normalizarIdentificador(v.chassi);
  return {
    ...v,
    empresa_nome: a.nomeLoja(v.cod_empresa),
    fipe: a.fipe.get(ch) ?? null,
    fipe_confirmada: a.fipeConfirmada.get(ch) ?? null,
    aa: a.aaPorPlaca.get(normalizarPlaca(v.placa)) ?? null,
    renavam: a.renavam?.get(v.chassi)?.renavam ?? null,
    renavam_valido: a.renavam?.get(v.chassi)?.valido ?? null,
  };
}

/** Como a célula FIPE da grade se mostra para um carro. */
export type EstadoFipeCelula = {
  /** Há FIPE confirmada (isFipeConfirmado). Sem ela, a célula oferece "Definir FIPE". */
  confirmada: boolean;
  /** Override humano (score >= SCORE_MANUAL = 1,5): versão do drawer ou valor digitado. Selo "manual". */
  manual: boolean;
  /** Valor digitado na grade (manual sem versão/referência da tabela FIPE). */
  digitada: boolean;
  /** Rótulo do override ("Digitado por Fulano" / modelo FIPE escolhido), para o tooltip. */
  rotulo: string | null;
  /** Quando o override foi gravado (ISO), para o tooltip. */
  em: string | null;
};

const SEM_FIPE: EstadoFipeCelula = { confirmada: false, manual: false, digitada: false, rotulo: null, em: null };

/** chassi normalizado → estado da célula FIPE (itens do batch; carro sem item = sem FIPE). */
export function mapaEstadoFipe(batch: BatchResult | null | undefined): Map<string, EstadoFipeCelula> {
  const m = new Map<string, EstadoFipeCelula>();
  for (const item of Object.values(batch?.items ?? {})) {
    const manual = ehFipeManual(item);
    m.set(normalizarIdentificador(item.chassi), {
      confirmada: isFipeConfirmado(item),
      manual,
      digitada: ehFipeDigitada(item),
      rotulo: manual ? item.match.modeloNome.trim() || null : null,
      em: manual ? (item.atualizadoEm ?? null) : null,
    });
  }
  return m;
}

export function estadoFipe(mapa: ReadonlyMap<string, EstadoFipeCelula>, chassi: string): EstadoFipeCelula {
  return mapa.get(normalizarIdentificador(chassi)) ?? SEM_FIPE;
}

/** O que fazer com o que a pessoa digitou na célula FIPE da grade. */
export type EdicaoFipe =
  | { acao: "gravar"; preco: number }
  | { acao: "voltar" }
  | { acao: "recusar"; erro: string };

/**
 * Valor digitado na célula FIPE (já lido por `lerEntrada(…, "moeda")`):
 *   - número > 0 → grava como FIPE digitada (vale para o site todo);
 *   - vazio com override manual → apaga o manual e volta ao automático;
 *   - vazio sobre FIPE automática/sem FIPE → recusa (não há manual a apagar).
 */
export function decidirEdicaoFipe(valor: number | string | null, estado: EstadoFipeCelula): EdicaoFipe {
  if (valor == null) {
    return estado.manual
      ? { acao: "voltar" }
      : { acao: "recusar", erro: "Não há FIPE manual para apagar: digite o valor certo por cima." };
  }
  if (typeof valor !== "number" || !Number.isFinite(valor)) return { acao: "recusar", erro: "Número inválido." };
  if (valor <= 0) return { acao: "recusar", erro: "FIPE precisa ser maior que zero." };
  return { acao: "gravar", preco: Math.round(valor * 100) / 100 };
}
