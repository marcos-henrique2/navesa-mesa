/**
 * Tipos e regra de confiança do batch FIPE — módulo PURO (sem browser, sem
 * Supabase, sem React). Extraído de `batch.ts` pra ser reutilizável pelos
 * mappers de linha (`@/lib/data/mappers/fipe-batch`) e, futuramente, pelo
 * serviço Node do cérebro. `batch.ts` re-exporta tudo daqui.
 */
import type { FipeMatch } from "@/lib/fipe/types";

export type BatchFipeItem = {
  chassi: string;
  precoFipe: number;
  match: FipeMatch;
  /**
   * Score do match de modelo que originou esse preço (`findModelos`).
   *
   * `null` = procedência desconhecida (linha gravada antes da coluna `score` existir).
   * Tratamos `null` como NÃO confirmado — as linhas legadas são justamente as que
   * podem carregar o preço contaminado. Overrides manuais do `FipeReviewDrawer`
   * gravam `SCORE_MANUAL` (1) porque foram escolhidos por um humano.
   */
  score: number | null;
  /**
   * `true` só quando o guard `validarPlausibilidadeFipe` RODOU e aprovou.
   *
   * Score alto prova que o nome do modelo casou; não prova que o preço faz
   * sentido pro carro. Sem `custo_total` o guard não roda — e um item nunca
   * verificado precisa ser distinguível de um verificado e aprovado, inclusive
   * depois de um reload. Por isso o sinal é persistido, não só reportado.
   */
  plausibilidadeVerificada: boolean;
  /**
   * Rótulo da tabela FIPE de onde o preço veio (`"julho/2026"`).
   *
   * `null` = linha gravada antes da migration 022, quando a referência não era
   * registrada. Essas são justamente as linhas do bug de defasagem: o cache
   * antigo tinha TTL de 30 dias e chave SEM referência, então `fipe_batch`
   * chegou a ter preços de tabelas diferentes convivendo (medido: R$ 5.841 de
   * diferença no mesmo carro entre junho e julho/2026). Sem saber de qual mês
   * cada número veio, nenhum deles é auditável — por isso `isFipeConfirmado`
   * trata `null` como não confirmado.
   */
  fipeReferencia: string | null;
  /** Código numérico da referência (`335`) — é o que reproduz a consulta na API. */
  fipeReferenciaCod: number | null;
  /** `atualizado_em` da linha (ISO). Opcional: só quem lê do banco/grava override preenche. */
  atualizadoEm?: string | null;
};

export type BatchFipeError = {
  chassi: string;
  modelo: string;
  motivo:
    | "marca-nao-encontrada"
    | "modelo-nao-encontrado"
    | "ano-nao-encontrado"
    | "erro-api"
    /** Não consultado: a rodada parou num 429 antes de chegar neste grupo. Volta na rodada seguinte. */
    | "limite-taxa"
    | "preco-implausivel"
    | "score-baixo"
    /** Match aceito, mas sem `custo_total` — o guard de plausibilidade não pôde rodar. */
    | "sem-custo-referencia"
    /** Preço sem tabela FIPE registrada — não é auditável nem reproduzível. */
    | "sem-referencia-fipe"
    /** FIPE muito acima do custo: pode ser compra bem-feita OU match errado. Humano decide. */
    | "revisao-recomendada";
  detalhe?: string;
};

export type BatchResult = {
  timestamp: number;
  items: Record<string, BatchFipeItem>; // chassi → resultado
  erros: BatchFipeError[];
  totalGrupos: number;
  totalVeiculos: number;
  /**
   * Mensagem de falha ao gravar o batch no Supabase, ou `null` se persistiu.
   *
   * Antes essa falha era engolida por um `console.warn` e a UI seguia exibindo
   * "Pronto: N carros com FIPE" com ZERO linha gravada. Dado financeiro não
   * pode falhar em silêncio — o caller é obrigado a olhar esse campo.
   */
  persistenciaErro: string | null;
  /**
   * Preenchido quando a rodada PAROU no meio por limite de taxa da API (429).
   * O que foi obtido até ali é gravado normalmente; os grupos não processados
   * entram em `erros` como `erro-api` e voltam na próxima rodada. Opcional pra
   * não obrigar os construtores de `BatchResult` que não fazem consulta
   * (override manual, leitura do banco) a carregarem o campo.
   */
  interrompidoPorLimite?: string | null;
};

/** Score mínimo de `findModelos` pra exibir/usar o preço FIPE como referência. */
export const FIPE_SCORE_MIN = 0.6;

/**
 * Score gravado pelo sync quando REVOGA uma linha que estava confirmada: o
 * matcher atual não sustenta mais aquele modelo e a rodada não confirmou outro
 * (ver `decidirRebaixamentosFipe`). O preço antigo fica na linha só pra
 * auditoria/revisão no drawer — não conta como confirmado.
 */
export const SCORE_REVOGADO = 0;

/**
 * Score atribuído a um preço escolhido por um humano: versão escolhida na tabela FIPE
 * (`FipeReviewDrawer`) ou valor digitado na grade do relatório.
 *
 * 1.5 fica FORA da faixa que `findModelos` produz (no máximo 1.1) — é o que
 * permite ao sync reconhecer o override e não revalidá-lo, sobrescrevê-lo nem
 * rebaixá-lo (ver `revalidarConfirmadosFipe`, `filtrarVeiculosPendentesFipe`,
 * `decidirRebaixamentosFipe`). Até 12/2026 o valor era 1, que o matcher também
 * produz; linhas antigas com 1 são tratadas como automáticas (conferido: as 33
 * em estoque com score 1 coincidiam com a escolha do matcher da época).
 * Cabe em `fipe_batch.score numeric(4,3)`.
 */
export const SCORE_MANUAL = 1.5;

/** `true` quando o preço foi definido por um humano (drawer ou valor digitado). */
export function ehFipeManual(item: Pick<BatchFipeItem, "score"> | null | undefined): boolean {
  return item?.score != null && item.score >= SCORE_MANUAL;
}

/**
 * `true` quando o preço foi DIGITADO à mão (grade do relatório), sem versão da tabela FIPE:
 * override manual sem referência. Existe para carro que não está na FIPE (Audi Q7 55 TFSI,
 * Troller T4 XLT, Haval H6 PHEV) ou que o matcher não resolve.
 */
export function ehFipeDigitada(item: Pick<BatchFipeItem, "score" | "fipeReferencia"> | null | undefined): boolean {
  return ehFipeManual(item) && !item?.fipeReferencia;
}

/** Prefixo do rótulo gravado em `fipe_modelo_nome` de um valor digitado (autoria sem DDL). */
export const PREFIXO_FIPE_DIGITADA = "Digitado por ";

/**
 * Item do batch para um valor FIPE DIGITADO na grade: score manual, sem versão/referência da
 * tabela, plausibilidade atestada pela pessoa. `autor` vai no rótulo do modelo
 * ("Digitado por Fulano"), que é o que Estoque/drawer/cérebro mostram no lugar do modelo FIPE.
 */
export function itemFipeDigitada(chassi: string, preco: number, autor: string | null, agora: Date): BatchFipeItem {
  if (!Number.isFinite(preco) || preco <= 0) throw new Error("FIPE digitada precisa ser um valor maior que zero.");
  const nome = autor?.trim();
  return {
    chassi,
    // Centavo exato: o mesmo arredondamento da célula preenchível (`lerEntrada`).
    precoFipe: Math.round(preco * 100) / 100,
    match: {
      marcaCod: "",
      marcaNome: "",
      modeloCod: 0,
      modeloNome: nome ? `${PREFIXO_FIPE_DIGITADA}${nome}` : "Digitado à mão",
      anoCod: "",
      anoNome: "",
    },
    score: SCORE_MANUAL,
    plausibilidadeVerificada: true,
    fipeReferencia: null,
    fipeReferenciaCod: null,
    atualizadoEm: agora.toISOString(),
  };
}

/**
 * `true` só quando as TRÊS provas existem: o nome do modelo casou bem (score),
 * o preço foi confrontado com o custo do carro (plausibilidade verificada) e
 * sabemos de QUAL tabela FIPE o número veio (referência).
 *
 * As duas primeiras impedem que o caminho de vendas — que rodava sem
 * `custo_total` — produza linhas que parecem confirmadas mas nunca passaram por
 * checagem de valor.
 *
 * A terceira é a que fecha a defasagem: um preço sem referência pode ser de
 * qualquer mês, e meses vizinhos diferem em milhares de reais no mesmo carro.
 * "Está certo" e "está desatualizado" são indistinguíveis sem ela, então o
 * número não pode alimentar precificação — cai no proxy de custo até o batch
 * rodar de novo e carimbar a tabela.
 *
 * Exceção: override manual (`score >= SCORE_MANUAL`) é confirmado só com preço > 0 —
 * inclusive o valor digitado, que não tem referência nem match de modelo.
 * Espelho em SQL: `estoque_registrar_diff` (migration 061).
 */
export function isFipeConfirmado(item: BatchFipeItem | null | undefined): boolean {
  if (!item) return false;
  // Override humano (versão escolhida ou valor digitado): quem atesta o preço é a pessoa.
  // O valor digitado não tem tabela de referência — e não deve ter: não veio da FIPE.
  if (ehFipeManual(item)) return item.precoFipe > 0;
  if (item.score == null) return false;
  if (!item.plausibilidadeVerificada) return false;
  if (!item.fipeReferencia) return false;
  return item.score >= FIPE_SCORE_MIN && item.precoFipe > 0;
}
