/**
 * BATCH FIPE MATCHER
 *
 * Resolve preço FIPE pra um array inteiro de veículos do estoque ou histórico de vendas.
 *
 * Estratégia:
 *   1. Agrupa veículos por (marca, modelo, ano, comb) — muitos carros iguais → 1 chamada FIPE.
 *   2. Pra cada grupo único: resolve marca → modelos → ano → valor (4 chamadas).
 *   3. Aplica o resultado em cada veículo do grupo, validando plausibilidade
 *      individualmente (`custo_total` é por veículo).
 *   4. Salva tudo no Supabase indexado por chassi.
 *
 * Cache: persiste o batch result no Supabase (tabela fipe_batch). Hook useFipeBatch
 * mantém uma cópia em memória pra leitura síncrona reativa.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { VeiculoParsed } from "@/lib/parsers/nbs-xlsx";
import type { FipeMarca, FipeMatch, FipeModelo, FipeReferencia } from "./types";
import { findMarca, findModelos, findAno, anoFipeExato, combustivelEfetivo } from "./matcher";
import {
  getMarcas,
  getModelos,
  getAnos,
  getValor,
  getReferenciaAtual,
  parseFipeValor,
  ehErroLimiteTaxa,
  normalizarNomeModeloFipe,
  usandoApiV2,
} from "./service";
import { hojeLocal } from "@/lib/utils/data-local";
import {
  loadBatchFromSupabase,
  saveBatchToSupabase,
  clearBatchSupabase,
  apagarFipeManualSupabase,
  FipeSemPermissaoError,
} from "@/lib/data/fipe-batch";
import {
  FIPE_SCORE_MIN,
  ehFipeManual,
  itemFipeDigitada,
  isFipeConfirmado,
  type BatchFipeItem,
  type BatchFipeError,
  type BatchResult,
} from "@/lib/fipe/batch-tipos";

export { FIPE_SCORE_MIN, isFipeConfirmado };
export type { BatchFipeItem, BatchFipeError, BatchResult };

const BATCH_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 dias (FIPE muda mensalmente, mas estoque diariamente)
/**
 * Pausa entre grupos (caminho do browser). O sync de 2h não depende disto: ele
 * configura `intervaloMinimoMs` no cliente (~1 req/s, dentro dos 50–60 req/min
 * recomendados pela FIPE), que espaça cada requisição real.
 */
const DELAY_BETWEEN_CALLS_MS = 100;
/** Candidatos de modelo considerados quando o 1º só tem o ano vizinho (ver `runFipeBatch`). */
const CANDIDATOS_ANO = 3;
const EVT = "navesa-mesa:fipe-batch-updated";
/** B.2b-F12: dispara quando o set de chassis com FIPE local "dirty" muda. */
const EVT_DIRTY = "navesa-mesa:fipe-dirty-updated";

// Regras puras de confiança/desvio: implementação em `@/lib/fipe/confianca`.
import { validarPlausibilidadeFipe, SCORE_MANUAL } from "@/lib/fipe/confianca";
export {
  SCORE_MANUAL,
  FIPE_RATIO_MIN,
  FIPE_RATIO_REVISAO,
  validarPlausibilidadeFipe,
  itemFipeConfiavel,
  precoFipeConfiavel,
  contarFipeConfirmada,
  calcularDesvioFipe,
} from "@/lib/fipe/confianca";
export type { PlausibilidadeFipe } from "@/lib/fipe/confianca";

/**
 * Linha mínima de `fipe_batch` necessária pra decidir se um veículo já tem FIPE
 * confirmada NESTA referência (e por isso pode ser pulado na rodada). Subconjunto
 * deliberado — o caller (script de sync) só precisa ler essas 4 colunas.
 */
export type FipeBatchStatusRow = {
  chassi: string;
  score: number | null;
  plausibilidade_verificada: boolean | null;
  fipe_referencia_cod: number | null;
  /** Última gravação da linha — usado pra limitar a retentativa a 1x/dia. */
  atualizado_em?: string | null;
  /** Marca/modelo FIPE gravados — usados pra revalidar o match (`revalidarConfirmadosFipe`). */
  fipe_marca_cod?: string | null;
  fipe_modelo_cod?: number | null;
  /** Ano FIPE gravado ("2024 Diesel") — sustenta candidato que não é o 1º (`revalidarConfirmadosFipe`). */
  fipe_ano_nome?: string | null;
  /** Demais colunas da versão gravada — usadas pra reconsultar o override do drawer (`reconsultarManuaisComVersao`). */
  fipe_marca_nome?: string | null;
  fipe_modelo_nome?: string | null;
  fipe_ano_cod?: string | null;
};

/** Linha de override humano (drawer ou valor digitado): o sync não mexe nela. */
function linhaManual(r: FipeBatchStatusRow): boolean {
  return r.score != null && Number(r.score) >= SCORE_MANUAL;
}

/** Mesma regra de `isFipeConfirmado`, aplicada à linha crua (sem olhar a referência). */
function linhaConfirmada(r: FipeBatchStatusRow): boolean {
  return isFipeConfirmado({
    chassi: r.chassi,
    precoFipe: 1,
    match: { marcaCod: "", marcaNome: "", modeloCod: 0, modeloNome: "", anoCod: "", anoNome: "" },
    score: r.score == null ? null : Number(r.score),
    plausibilidadeVerificada: r.plausibilidade_verificada === true,
    fipeReferencia: "confirmado",
    fipeReferenciaCod: r.fipe_referencia_cod,
  });
}

/**
 * Última tentativa SEM SUCESSO de um chassi que não gerou linha em `fipe_batch`
 * (marca/modelo/ano não encontrados, preço implausível). Mantido pelo script de
 * sync num arquivo local, porque essas falhas não deixam rastro no banco.
 */
export type FipeTentativa = { refCod: number; em: string };

export type OpcoesRetentativaDiaria = {
  agora: Date;
  /** chassi → última tentativa sem sucesso registrada localmente. */
  tentativas?: Record<string, FipeTentativa>;
};

/** `true` se `iso` cai no mesmo dia (calendário de Brasília) que `agora`. */
function mesmoDia(iso: string | null | undefined, agora: Date): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  return hojeLocal(d) === hojeLocal(agora);
}

/**
 * Filtra os veículos que AINDA precisam passar pelo batch FIPE nesta referência.
 *
 * Usado pelo script de sync (roda a cada 2h) pra não rebuscar carro que já tem
 * FIPE confirmada no mês corrente — preço FIPE só muda quando a tabela vira.
 *
 * "Confirmado nesta referência" reusa `isFipeConfirmado` (score alto E
 * plausibilidade verificada) em vez de reimplementar uma versão parcial dela.
 * A primeira versão deste filtro checava só `plausibilidade_verificada &&
 * fipe_referencia_cod === ref`, sem olhar `score` — deixava passar um carro com
 * score baixo (ex. 0.2, match de modelo ruim, só passou do piso de 0.15 de
 * `findModelos`) cujo PREÇO coincidentemente bateu com o custo do veículo. Esse
 * carro ficava marcado "já rodou com sucesso" e era pulado em toda rodada
 * seguinte até a referência virar (até 1 mês), mesmo nunca tendo sido
 * genuinamente confirmado — exatamente o cenário que este filtro existe pra
 * evitar.
 *
 * Override manual (`score >= SCORE_MANUAL`, versão escolhida no drawer ou valor digitado na
 * grade) NUNCA é pendente, em referência nenhuma: reprocessar faria o upsert do matcher
 * sobrescrever a decisão humana (na virada do mês, ou sempre, no valor digitado, que não tem
 * referência). Para voltar ao automático, apaga-se a linha (`voltarFipeAutomatica`). O preço do
 * override do drawer acompanha a tabela por outro caminho, sem matcher:
 * `reconsultarManuaisComVersao`.
 */
export function filtrarVeiculosPendentesFipe(
  veiculos: VeiculoParsed[],
  batchExistente: FipeBatchStatusRow[],
  refCodigo: number,
  retentativaDiaria?: OpcoesRetentativaDiaria,
): VeiculoParsed[] {
  const confirmadosNestaReferencia = new Set(
    batchExistente
      .filter((r) => linhaManual(r) || (r.fipe_referencia_cod === refCodigo && linhaConfirmada(r)))
      .map((r) => r.chassi),
  );
  const pendentes = veiculos.filter((v) => !confirmadosNestaReferencia.has(v.chassi));
  if (!retentativaDiaria) return pendentes;

  // Retentativa no máximo 1x/dia (sync de 2h). Carro que JÁ falhou hoje nesta
  // referência quase sempre falha igual nas próximas 11 rodadas do dia (o
  // matcher e o custo não mudam de hora em hora) — e cada repetição gastava
  // cota da API gratuita até estourar (429) cedo no dia. Nunca tentado,
  // referência anterior e falha de ontem continuam entrando.
  const { agora, tentativas = {} } = retentativaDiaria;
  const tentadosHoje = new Set<string>();
  for (const r of batchExistente) {
    if (r.fipe_referencia_cod === refCodigo && mesmoDia(r.atualizado_em, agora)) tentadosHoje.add(r.chassi);
  }
  for (const [chassi, t] of Object.entries(tentativas)) {
    if (t.refCod === refCodigo && mesmoDia(t.em, agora)) tentadosHoje.add(chassi);
  }
  return pendentes.filter((v) => !tentadosHoje.has(v.chassi));
}

export type RevalidacaoFipe = {
  /** Carros cuja linha confirmada o matcher ATUAL não sustenta mais — vão pro batch de novo. */
  reprocessar: VeiculoParsed[];
  /** Chassis de `reprocessar`: se a rodada não confirmar um preço novo, a linha é rebaixada. */
  desconfiados: Set<string>;
  /** Linhas confirmadas conferidas contra o matcher atual. */
  conferidos: number;
  /** Preenchido quando parou num 429 ao baixar uma lista de modelos (o resto fica como está). */
  interrompidoPorLimite: string | null;
  /**
   * Preenchido quando a fração de desconfiados passou de `REVALIDACAO_FRACAO_MAX`:
   * nesse caso nada é reprocessado nem rebaixado (ver a constante).
   */
  suspeita: string | null;
};

/**
 * Teto de linhas confirmadas que a revalidação pode contestar numa rodada.
 *
 * A troca esperada de uma correção do matcher é pontual (na simulação de
 * 12/2026, ~20% das linhas). Se mais que isso discorda, a causa provável não é
 * o matcher — é a FONTE: códigos de modelo da v2 (com token) diferentes dos da
 * v1 gravados, lista de modelos vazia/truncada. Rebaixar em massa nesse caso
 * apagaria o relatório; melhor não mexer e avisar no log.
 */
export const REVALIDACAO_FRACAO_MAX = 0.3;
/** Abaixo disto a fração não é estatística — a trava acima não se aplica. */
const REVALIDACAO_AMOSTRA_MIN = 20;

/**
 * Revalida as linhas JÁ CONFIRMADAS dos carros em estoque contra o matcher atual.
 *
 * Sem isto, uma correção do matcher só chegaria ao relatório na virada da
 * tabela: o sync pula quem está confirmado na referência corrente. Para cada
 * carro com linha confirmada (de qualquer referência), refaz marca + modelo com
 * a lista de modelos da referência corrente — que já está no cache em disco,
 * porque foi baixada pra confirmar esses mesmos carros; no pior caso custa uma
 * requisição por marca, no ritmo do cliente (1,1 s) e parando no 1º 429.
 *
 * Fica "desconfiado" (reprocessa e, se não confirmar de novo, é rebaixado):
 *   - a marca não resolve mais, ou resolve pra outra;
 *   - o matcher não acha candidato seguro (vazio ou score < mínimo);
 *   - o candidato de agora é OUTRO modelo FIPE.
 *
 * Override manual (`score >= SCORE_MANUAL`) nunca é revalidado: foi um humano
 * que escolheu, justamente onde o matcher errava.
 */
export async function revalidarConfirmadosFipe(
  veiculos: VeiculoParsed[],
  batchExistente: FipeBatchStatusRow[],
  fipeMarcas: FipeMarca[],
  obterModelos: (marcaCod: string) => Promise<FipeModelo[]>,
  opcoes: { forcar?: boolean } = {},
): Promise<RevalidacaoFipe> {
  const linhas = new Map(batchExistente.map((r) => [r.chassi, r]));
  const listas = new Map<string, FipeModelo[]>();
  const reprocessar: VeiculoParsed[] = [];
  const desconfiados = new Set<string>();
  let conferidos = 0;
  let interrompidoPorLimite: string | null = null;

  for (const v of veiculos) {
    const r = linhas.get(v.chassi);
    if (!r || !linhaConfirmada(r)) continue;
    if (Number(r.score) >= SCORE_MANUAL) continue;

    const marca = findMarca(v.marca ?? "", fipeMarcas);
    let sustenta = false;
    if (marca && marca.codigo === String(r.fipe_marca_cod ?? "")) {
      let lista = listas.get(marca.codigo);
      if (!lista) {
        try {
          lista = await obterModelos(marca.codigo);
        } catch (err) {
          if (ehErroLimiteTaxa(err)) {
            interrompidoPorLimite = `Revalidação FIPE interrompida: ${err instanceof Error ? err.message : String(err)}`;
            break;
          }
          // Lista indisponível (erro transitório): não dá pra afirmar nada — mantém a linha.
          continue;
        }
        listas.set(marca.codigo, lista);
      }
      // Sustenta: o gravado é o 1º candidato seguro, ou outro candidato seguro
      // com o ano EXATO gravado — o batch escolhe assim quando o 1º não tem o
      // ano (ver CANDIDATOS_ANO em runFipeBatch).
      const candidatos = findModelos(v.modelo, lista, CANDIDATOS_ANO, v.combustivel ?? null).filter(
        (c) => c.score >= FIPE_SCORE_MIN,
      );
      const idx = candidatos.findIndex((c) => c.modelo.codigo === Number(r.fipe_modelo_cod));
      const anoGravadoExato =
        !!r.fipe_ano_nome && anoFipeExato(v.ano_modelo, { codigo: "", nome: r.fipe_ano_nome });
      sustenta = idx === 0 || (idx > 0 && anoGravadoExato);
    }
    conferidos++;
    if (!sustenta) {
      reprocessar.push(v);
      desconfiados.add(v.chassi);
    }
  }
  if (
    !opcoes.forcar &&
    conferidos >= REVALIDACAO_AMOSTRA_MIN &&
    desconfiados.size / conferidos > REVALIDACAO_FRACAO_MAX
  ) {
    const suspeita =
      `Revalidação FIPE suspensa: ${desconfiados.size} de ${conferidos} linhas confirmadas divergem do matcher ` +
      `(> ${Math.round(REVALIDACAO_FRACAO_MAX * 100)}%). Provável divergência de fonte (códigos v1/v2, lista de ` +
      `modelos incompleta) — nada foi reprocessado nem rebaixado. Conferido o motivo, rode com ` +
      `FIPE_REVALIDAR_FORCAR=1 para aplicar mesmo assim.`;
    return { reprocessar: [], desconfiados: new Set(), conferidos, interrompidoPorLimite, suspeita };
  }
  return { reprocessar, desconfiados, conferidos, interrompidoPorLimite, suspeita: null };
}

/** Override reconsultado + como a linha estava quando foi lida (pro UPDATE condicional). */
export type ManualReconsultado = { item: BatchFipeItem; lido: { refCod: number; modeloCod: number } };

export type ReconsultaManuais = {
  /** Overrides do drawer com preço da referência corrente (mesma versão, `SCORE_MANUAL`). */
  itens: ManualReconsultado[];
  /** Reconsulta que falhou: a linha fica como está (preço do mês anterior), nunca rebaixa. */
  falhas: { chassi: string; detalhe: string }[];
  /** Preenchido quando parou num 429 (o resto tenta na próxima rodada). */
  interrompidoPorLimite: string | null;
};

/**
 * Virada da tabela FIPE para os overrides escolhidos no drawer ("Definir FIPE").
 *
 * A pessoa escolheu a VERSÃO (marca/modelo/ano); o preço é da tabela. Então, quando a
 * referência vira, reconsulta o preço da MESMA versão gravada na referência corrente e devolve
 * itens com preço + referência novos, mantendo `SCORE_MANUAL` (o matcher nunca entra aqui).
 * Se a reconsulta falhar, a linha fica com o preço antigo — nunca é rebaixada nem apagada.
 *
 * A FIPE DIGITADA (manual sem versão/referência) fica de fora: não há o que reconsultar, ela
 * vale até alguém digitar outra ou voltar para o automático.
 */
export async function reconsultarManuaisComVersao(
  veiculos: VeiculoParsed[],
  batchExistente: FipeBatchStatusRow[],
  ref: FipeReferencia,
  obterValor: (marcaCod: string, modeloCod: number, anoCod: string) => Promise<{ Valor: string }>,
  agora: Date,
  /** Falhas registradas em disco: quem já falhou hoje (Brasília) nesta referência só tenta amanhã. */
  tentativas: Record<string, FipeTentativa> = {},
): Promise<ReconsultaManuais> {
  const emEstoque = new Set(veiculos.map((v) => v.chassi));
  const itens: ManualReconsultado[] = [];
  const falhas: { chassi: string; detalhe: string }[] = [];
  let interrompidoPorLimite: string | null = null;
  for (const r of batchExistente) {
    if (!emEstoque.has(r.chassi) || !linhaManual(r)) continue;
    if (r.fipe_referencia_cod == null || r.fipe_referencia_cod === ref.codigo) continue; // digitada / já em dia
    const marcaCod = r.fipe_marca_cod?.trim();
    const modeloCod = r.fipe_modelo_cod == null ? 0 : Number(r.fipe_modelo_cod);
    const anoCod = r.fipe_ano_cod?.trim();
    if (!marcaCod || !(modeloCod > 0) || !anoCod) continue; // sem versão completa: não há o que reconsultar
    const t = tentativas[r.chassi];
    if (t && t.refCod === ref.codigo && mesmoDia(t.em, agora)) continue; // falhou hoje: amanhã
    const lido = { refCod: r.fipe_referencia_cod, modeloCod };
    try {
      const preco = parseFipeValor((await obterValor(marcaCod, modeloCod, anoCod)).Valor);
      if (!Number.isFinite(preco) || preco <= 0) {
        falhas.push({ chassi: r.chassi, detalhe: "FIPE devolveu preço inválido" });
        continue;
      }
      itens.push({ lido, item: {
        chassi: r.chassi,
        precoFipe: preco,
        match: {
          marcaCod,
          marcaNome: r.fipe_marca_nome ?? "",
          modeloCod,
          modeloNome: r.fipe_modelo_nome ?? "",
          anoCod,
          anoNome: r.fipe_ano_nome ?? "",
        },
        score: SCORE_MANUAL,
        plausibilidadeVerificada: true,
        fipeReferencia: ref.mes,
        fipeReferenciaCod: ref.codigo,
        atualizadoEm: agora.toISOString(),
      } });
    } catch (err) {
      const detalhe = err instanceof Error ? err.message : String(err);
      if (ehErroLimiteTaxa(err)) {
        interrompidoPorLimite = `Reconsulta das FIPEs manuais interrompida: ${detalhe}`;
        break;
      }
      falhas.push({ chassi: r.chassi, detalhe });
    }
  }
  return { itens, falhas, interrompidoPorLimite };
}

/**
 * Registra as falhas da reconsulta dos manuais no mesmo arquivo de tentativas do sync: no
 * máximo 1 tentativa por carro por dia nesta referência (`reconsultarManuaisComVersao` pula).
 */
export function registrarFalhasReconsulta(
  tentativas: Record<string, FipeTentativa>,
  falhas: { chassi: string }[],
  refCodigo: number,
  agora: Date,
): Record<string, FipeTentativa> {
  const out = { ...tentativas };
  for (const f of falhas) out[f.chassi] = { refCod: refCodigo, em: agora.toISOString() };
  return out;
}

/** Falhas que não são da API: repetir amanhã dá o mesmo resultado. */
const MOTIVOS_FALHA_DEFINITIVA = new Set<BatchFipeError["motivo"]>([
  "marca-nao-encontrada",
  "modelo-nao-encontrado",
  "ano-nao-encontrado",
  "preco-implausivel",
]);

/**
 * Decide quais linhas CONFIRMADAS devem ser rebaixadas depois de uma rodada.
 *
 * Só olha carros que esta rodada processou e cuja linha estava confirmada:
 *   - se a rodada gravou item novo pro chassi, o upsert já substituiu a linha;
 *   - desconfiado pela revalidação e sem item novo → rebaixa (o modelo gravado
 *     não é mais o que o matcher sustenta, qualquer que seja o motivo da falha
 *     — inclusive 429: FIPE errada é pior que vazio);
 *   - linha de referência anterior, reprocessada pela virada da tabela, que
 *     falhou por motivo definitivo (sem modelo/ano, preço implausível) → rebaixa.
 *     Falha de API/429 mantém o preço do mês anterior até a próxima tentativa:
 *     é isso que evita esvaziar o relatório na virada.
 *
 * Se a gravação da rodada falhou, nenhum item novo chegou ao banco — a regra
 * é aplicada como se a rodada não tivesse produzido item.
 *
 * `semConsulta` são os rebaixados que nem chegaram a ser consultados (a rodada
 * parou num 429): são gravados SEM carimbar `atualizado_em` de hoje, pra não
 * contarem como "já tentado hoje" e voltarem na próxima rodada.
 */
export function decidirRebaixamentosFipe(
  processados: VeiculoParsed[],
  batchExistente: FipeBatchStatusRow[],
  desconfiados: Set<string>,
  resultado: BatchResult,
  refCodigo: number,
): { rebaixar: string[]; semConsulta: string[] } {
  const linhas = new Map(batchExistente.map((r) => [r.chassi, r]));
  const itensGravados = resultado.persistenciaErro ? {} : resultado.items;
  const motivos = new Map<string, Set<BatchFipeError["motivo"]>>();
  for (const e of resultado.erros) {
    if (!motivos.has(e.chassi)) motivos.set(e.chassi, new Set());
    motivos.get(e.chassi)!.add(e.motivo);
  }
  const rebaixar = new Set<string>();
  const semConsulta = new Set<string>();
  for (const v of processados) {
    const r = linhas.get(v.chassi);
    if (!r || !linhaConfirmada(r)) continue;
    // Override humano nunca é rebaixado pelo sync (nem chega a ser processado — ver o filtro).
    if (linhaManual(r)) continue;
    if (itensGravados[v.chassi]) continue;
    const falhas = motivos.get(v.chassi);
    if (desconfiados.has(v.chassi)) {
      rebaixar.add(v.chassi);
      if (falhas?.has("limite-taxa")) semConsulta.add(v.chassi);
      continue;
    }
    if (r.fipe_referencia_cod !== refCodigo && falhas && [...falhas].some((m) => MOTIVOS_FALHA_DEFINITIVA.has(m))) {
      rebaixar.add(v.chassi);
    }
  }
  return { rebaixar: [...rebaixar], semConsulta: [...semConsulta] };
}

/**
 * Atualiza o registro local de tentativas sem sucesso depois de uma rodada.
 *
 * Toda falha do dia entra (não achou marca/modelo/ano, preço implausível,
 * score baixo, `erro-api` de verdade) — inclusive `erro-api`, que costuma ser
 * resposta ruim que se repete. A única exceção é `limite-taxa`: grupos que nem
 * chegaram a ser consultados porque a rodada parou num 429 têm que voltar já
 * na rodada seguinte. Chassi que deu certo sai do registro; entradas de outra
 * referência ou de antes de ontem são podadas.
 */
export function registrarTentativasFipe(
  anteriores: Record<string, FipeTentativa>,
  resultado: BatchResult,
  refCodigo: number,
  agora: Date,
): Record<string, FipeTentativa> {
  const limite = agora.getTime() - 2 * 24 * 60 * 60 * 1000;
  const out: Record<string, FipeTentativa> = {};
  for (const [chassi, t] of Object.entries(anteriores)) {
    const ts = new Date(t.em).getTime();
    if (t.refCod === refCodigo && Number.isFinite(ts) && ts >= limite) out[chassi] = t;
  }
  const em = agora.toISOString();
  for (const e of resultado.erros) {
    if (e.motivo === "limite-taxa") continue;
    out[e.chassi] = { refCod: refCodigo, em };
  }
  for (const [chassi, item] of Object.entries(resultado.items)) {
    if (isFipeConfirmado(item)) delete out[chassi];
  }
  return out;
}

/**
 * Maior `fipe_referencia_cod` já gravado no banco, se for MAIS NOVO que a
 * referência que esta rodada pretende usar; senão `null`.
 *
 * Acontece na virada do mês quando a lista de referências vem do cache (TTL
 * de 6h ou fallback de lista vencida após um 429) enquanto o browser — ou outra
 * rodada — já gravou preços da tabela nova. Seguir em frente faria o sync
 * sobrescrever preço do mês novo com preço do mês velho.
 */
export function referenciaMaisNovaNoBanco(
  batchExistente: FipeBatchStatusRow[],
  refCodigo: number,
): number | null {
  let max: number | null = null;
  for (const r of batchExistente) {
    if (r.fipe_referencia_cod != null && (max == null || r.fipe_referencia_cod > max)) max = r.fipe_referencia_cod;
  }
  return max != null && max > refCodigo ? max : null;
}

export type BatchProgress = {
  fase: "agrupando" | "marcas" | "resolvendo" | "concluido" | "erro";
  atual: number;
  total: number;
  mensagem: string;
  matchesAteAgora: number;
  errosAteAgora: number;
};

// ───── Cache em memória ─────────────────────────────────────────────────────

let cached: BatchResult | null = null;
let loaded = false;
let loadingPromise: Promise<BatchResult | null> | null = null;

/**
 * B.2b-F12: set de chassis cujo cache em memória DIVERGE do Supabase
 * (`upsertBatchItem` atualizou o cache mas a persistência falhou). UI usa
 * `isFipeDirty(chassi)` pra mostrar badge "FIPE local não sincronizado" e
 * alertar que decisão de precificação está sobre dado fantasma.
 */
const chassisDirty = new Set<string>();

function notify() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVT));
}

function notifyDirty() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVT_DIRTY));
}

/** Retorna `true` se o chassi tem override FIPE em memória que ainda não foi persistido. */
export function isFipeDirty(chassi: string): boolean {
  return chassisDirty.has(chassi);
}

/** Snapshot do set de chassis dirty (cópia — não muta o set interno). */
export function getFipeDirtyChassis(): string[] {
  return Array.from(chassisDirty);
}

/** Nome do evento DOM disparado quando o set dirty muda. UI escuta via `useEffect`. */
export const FIPE_DIRTY_EVENT = EVT_DIRTY;

/**
 * Carrega o batch do Supabase pro cache. Usado pelo hook na primeira renderização.
 * Idempotente — chamadas concorrentes reusam a mesma Promise.
 */
export async function ensureBatchLoaded(): Promise<BatchResult | null> {
  if (loaded) return cached;
  if (loadingPromise) return loadingPromise;
  loadingPromise = (async () => {
    try {
      const r = await loadBatchFromSupabase();
      if (r && Date.now() - r.timestamp <= BATCH_TTL_MS) cached = r;
      else cached = null;
      loaded = true;
      notify();
      return cached;
    } catch (err) {
      console.error("Falha ao carregar batch FIPE do Supabase:", err);
      loaded = true;
      return null;
    } finally {
      loadingPromise = null;
    }
  })();
  return loadingPromise;
}

/** Itens de override humano no cache em memória (chassi → item). */
function manuaisDoCache(): Map<string, BatchFipeItem> {
  const m = new Map<string, BatchFipeItem>();
  for (const it of Object.values(cached?.items ?? {})) if (ehFipeManual(it)) m.set(it.chassi, it);
  return m;
}

/** Resultado da rodada + os overrides manuais que já estavam no cache (a rodada não os toca). */
function comManuaisDoCache(r: BatchResult): BatchResult {
  const manuais = manuaisDoCache();
  if (manuais.size === 0) return r;
  return { ...r, items: { ...Object.fromEntries(manuais), ...r.items } };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Chave de agrupamento (carros iguais geram 1 só lookup FIPE). */
function groupKey(v: VeiculoParsed): string {
  const m = (v.marca ?? "").trim().toUpperCase();
  const md = (v.modelo ?? "").trim().toUpperCase();
  const a = v.ano_modelo ?? 0;
  const c = (v.combustivel ?? "").trim().toUpperCase();
  return `${m}|${md}|${a}|${c}`;
}

/**
 * Executa o batch matching. Chama onProgress periodicamente pra UI poder mostrar barra.
 *
 * `sb` é opcional: repassado pra `saveBatchToSupabase` na gravação final.
 * Permite rodar isso fora do browser (script Node do sync, sem sessão de
 * usuário) injetando um client de service-role. Sem `sb`, comportamento
 * idêntico ao de antes (client de browser via `getSupabase()`).
 */
export async function runFipeBatch(
  veiculos: VeiculoParsed[],
  onProgress?: (p: BatchProgress) => void,
  sb?: SupabaseClient,
): Promise<BatchResult> {
  const report = (p: BatchProgress) => onProgress?.(p);

  // Override humano (drawer ou valor digitado) não passa pelo matcher: o upsert da rodada o
  // sobrescreveria. No sync o filtro é `filtrarVeiculosPendentesFipe` (lê o banco); aqui cobre
  // o caminho do browser (FipeBatchRunner, vendas), que conhece o batch pelo cache.
  const manuaisNoCache = manuaisDoCache();
  if (manuaisNoCache.size > 0) veiculos = veiculos.filter((v) => !manuaisNoCache.has(v.chassi));

  if (veiculos.length === 0) {
    return {
      timestamp: Date.now(),
      items: {},
      erros: [],
      totalGrupos: 0,
      totalVeiculos: 0,
      persistenciaErro: null,
    };
  }

  // 1) Agrupa por chave
  report({ fase: "agrupando", atual: 0, total: veiculos.length, mensagem: "Agrupando carros similares...", matchesAteAgora: 0, errosAteAgora: 0 });
  const grupos = new Map<string, VeiculoParsed[]>();
  for (const v of veiculos) {
    const k = groupKey(v);
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k)!.push(v);
  }

  // 2) Descobre a referência corrente ANTES de qualquer consulta.
  //
  // É o pivô de toda a rodada: fixa a tabela em cada requisição e é gravada
  // junto do preço. Se falhar, o batch inteiro aborta — gravar preço sem saber
  // de que mês ele é foi exatamente o que produziu a defasagem que este código
  // corrige. Melhor não ter número do que ter um número não auditável.
  report({ fase: "marcas", atual: 0, total: grupos.size, mensagem: "Identificando a tabela FIPE do mês...", matchesAteAgora: 0, errosAteAgora: 0 });
  let ref: FipeReferencia;
  try {
    ref = await getReferenciaAtual();
  } catch (err) {
    const detalhe = err instanceof Error ? err.message : String(err);
    report({ fase: "erro", atual: 0, total: grupos.size, mensagem: "Não foi possível identificar a tabela FIPE.", matchesAteAgora: 0, errosAteAgora: 0 });
    throw new Error(
      `Não foi possível identificar a tabela FIPE de referência — nenhum preço foi buscado nem gravado, ` +
        `porque preço sem tabela não é auditável. Tente de novo em alguns minutos. Detalhe: ${detalhe}`,
    );
  }

  // 3) Baixa marcas FIPE uma vez (cacheado por referência)
  report({ fase: "marcas", atual: 0, total: grupos.size, mensagem: `Carregando marcas FIPE (${ref.mes})...`, matchesAteAgora: 0, errosAteAgora: 0 });
  const fipeMarcas = await getMarcas(ref.codigo);

  // 4) Resolve cada grupo
  const items: Record<string, BatchFipeItem> = {};
  const erros: BatchFipeError[] = [];
  let matches = 0;
  let idx = 0;
  let interrompidoPorLimite: string | null = null;
  const listaGrupos = Array.from(grupos.values());

  for (const veiculosGrupo of listaGrupos) {
    idx++;
    const sample = veiculosGrupo[0];
    report({
      fase: "resolvendo",
      atual: idx,
      total: grupos.size,
      mensagem: `Resolvendo ${sample.marca ?? "?"} ${sample.modelo ?? "?"} (${veiculosGrupo.length} carro${veiculosGrupo.length === 1 ? "" : "s"})`,
      matchesAteAgora: matches,
      errosAteAgora: erros.length,
    });

    try {
      // Marca
      const fipeMarca = findMarca(sample.marca ?? "", fipeMarcas);
      if (!fipeMarca) {
        for (const v of veiculosGrupo) erros.push({ chassi: v.chassi, modelo: v.modelo, motivo: "marca-nao-encontrada" });
        continue;
      }

      // Modelos (cacheado pela primeira marca)
      const fipeModelos = await getModelos(ref.codigo, fipeMarca.codigo);
      const modeloMatches = findModelos(sample.modelo, fipeModelos, CANDIDATOS_ANO, sample.combustivel ?? null);
      if (modeloMatches.length === 0) {
        for (const v of veiculosGrupo) erros.push({ chassi: v.chassi, modelo: v.modelo, motivo: "modelo-nao-encontrado" });
        continue;
      }
      let fipeModelo = modeloMatches[0].modelo;
      let score = modeloMatches[0].score;

      // Anos — com o combustível efetivo (nome do NBS, senão o código).
      const combAno = combustivelEfetivo(sample.modelo, sample.combustivel);
      const fipeAnos = await getAnos(ref.codigo, fipeMarca.codigo, fipeModelo.codigo);
      let fipeAno = findAno(sample.ano_modelo, combAno, fipeAnos);
      // Ano ausente ou só por vizinhança (±1): se outro candidato confirmado
      // tem o ano EXATO, é ele o modelo certo (o 1º pode ser a geração seguinte
      // ou a versão "(Híb.)" que não existia naquele ano). Sem ano exato em
      // lugar nenhum, um alternativo só substitui um 1º SEM ano. Só gasta
      // requisição nestes casos, que são raros.
      if (!fipeAno || !anoFipeExato(sample.ano_modelo, fipeAno)) {
        let vizinhoAlt: { modelo: typeof fipeModelo; score: number; ano: NonNullable<typeof fipeAno> } | null = null;
        let achouExato = false;
        for (const alt of modeloMatches.slice(1)) {
          if (alt.score < FIPE_SCORE_MIN) break;
          const anosAlt = await getAnos(ref.codigo, fipeMarca.codigo, alt.modelo.codigo);
          const anoAlt = findAno(sample.ano_modelo, combAno, anosAlt);
          if (!anoAlt) continue;
          if (anoFipeExato(sample.ano_modelo, anoAlt)) {
            fipeModelo = alt.modelo;
            score = alt.score;
            fipeAno = anoAlt;
            achouExato = true;
            break;
          }
          vizinhoAlt ??= { modelo: alt.modelo, score: alt.score, ano: anoAlt };
        }
        if (!achouExato && !fipeAno && vizinhoAlt) {
          fipeModelo = vizinhoAlt.modelo;
          score = vizinhoAlt.score;
          fipeAno = vizinhoAlt.ano;
        }
      }
      if (!fipeAno) {
        for (const v of veiculosGrupo) erros.push({ chassi: v.chassi, modelo: v.modelo, motivo: "ano-nao-encontrado" });
        continue;
      }

      // Valor
      const fipeValor = await getValor(ref, fipeMarca.codigo, fipeModelo.codigo, fipeAno.codigo);
      const precoFipe = parseFipeValor(fipeValor.Valor);
      if (!Number.isFinite(precoFipe) || precoFipe <= 0) {
        for (const v of veiculosGrupo) erros.push({ chassi: v.chassi, modelo: v.modelo, motivo: "erro-api", detalhe: `Valor inválido: ${fipeValor.Valor}` });
        continue;
      }
      // O preço tem que ser do modelo escolhido. Se a resposta fala de outro
      // modelo, o código consultado não aponta pro carro certo — recusa.
      // Só na v2 (com token): é lá que códigos de modelo podem divergir da v1.
      // Na v1 lista e valor vêm da mesma API e o caminho já é validado em produção.
      if (usandoApiV2() && normalizarNomeModeloFipe(fipeValor.Modelo) !== normalizarNomeModeloFipe(fipeModelo.nome)) {
        for (const v of veiculosGrupo) {
          erros.push({
            chassi: v.chassi,
            modelo: v.modelo,
            motivo: "erro-api",
            detalhe: `FIPE devolveu o modelo "${fipeValor.Modelo}" para a consulta de "${fipeModelo.nome}". Preço descartado.`,
          });
        }
        continue;
      }

      const match: FipeMatch = {
        marcaCod: fipeMarca.codigo,
        marcaNome: fipeMarca.nome,
        modeloCod: fipeModelo.codigo,
        modeloNome: fipeModelo.nome,
        anoCod: fipeAno.codigo,
        anoNome: fipeAno.nome,
      };

      // Ano só por vizinhança (±1, mesmo combustível): o preço é de OUTRO ano-
      // modelo. Grava pra aparecer no drawer, mas não confirma (fora do relatório).
      const anoExato = anoFipeExato(sample.ano_modelo, fipeAno);

      // O lookup é por grupo, mas a validação é POR VEÍCULO: `custo_total` é
      // individual, então um match ruim não contamina o grupo inteiro em bloco.
      for (const v of veiculosGrupo) {
        const plausivel = validarPlausibilidadeFipe(precoFipe, v.custo_total);
        if (!plausivel.ok) {
          erros.push({
            chassi: v.chassi,
            modelo: v.modelo,
            motivo: "preco-implausivel",
            detalhe: `${fipeModelo.nome} ${fipeAno.nome}: ${plausivel.detalhe}`,
          });
          continue;
        }

        // O sinal de "guard rodou E atestou" vai DENTRO do item, não só no array
        // de erros: o array morre no reload, o item é persistido.
        //
        // `revisaoRecomendada` entra como NÃO verificado de propósito: o preço
        // fica gravado e visível pro humano revisar no drawer, mas não alimenta
        // precificação enquanto ninguém confirmar. É o meio-termo entre descartar
        // (perde a compra bem-feita, e some sem rastro) e aceitar (envenena o
        // pricing quando o match está errado).
        items[v.chassi] = {
          chassi: v.chassi,
          precoFipe,
          match,
          score,
          plausibilidadeVerificada: plausivel.aplicado && !plausivel.revisaoRecomendada && anoExato,
          fipeReferencia: ref.mes,
          fipeReferenciaCod: ref.codigo,
        };

        if (plausivel.revisaoRecomendada || !anoExato) {
          erros.push({
            chassi: v.chassi,
            modelo: v.modelo,
            motivo: "revisao-recomendada",
            detalhe: plausivel.revisaoRecomendada
              ? `${fipeModelo.nome} ${fipeAno.nome}: ${plausivel.detalhe}`
              : `${fipeModelo.nome}: a FIPE não tem o ano ${sample.ano_modelo}; preço do ano vizinho ${fipeAno.nome} — confirme no drawer`,
          });
          continue;
        }

        if (score < FIPE_SCORE_MIN) {
          // Persistimos pra que o usuário possa revisar/corrigir no drawer, mas
          // registramos como não coberto — a UI vai exibir "FIPE não confirmada".
          erros.push({
            chassi: v.chassi,
            modelo: v.modelo,
            motivo: "score-baixo",
            detalhe: `score ${score.toFixed(2)} < ${FIPE_SCORE_MIN} em "${fipeModelo.nome}"`,
          });
          continue;
        }

        if (!plausivel.aplicado) {
          // Sem custo_total não dá pra validar. Não bloqueia, mas fica no relatório.
          erros.push({
            chassi: v.chassi,
            modelo: v.modelo,
            motivo: "sem-custo-referencia",
            detalhe: "custo_total ausente — plausibilidade não verificada",
          });
        }

        matches++;
      }

      // Delay leve só após chamadas reais (cache hits são instantâneos)
      await sleep(DELAY_BETWEEN_CALLS_MS);
    } catch (err) {
      const detalhe = err instanceof Error ? err.message : String(err);
      if (ehErroLimiteTaxa(err)) {
        // 429 = cota do dia acabou. Continuar só gera mais 429 (e prolonga o
        // bloqueio): para aqui, grava o que já foi obtido e deixa o resto —
        // este grupo inclusive — como `limite-taxa`, que volta na próxima rodada.
        interrompidoPorLimite =
          `Rodada FIPE interrompida no grupo ${idx}/${listaGrupos.length}: ${detalhe}`;
        for (const g of listaGrupos.slice(idx - 1)) {
          for (const v of g) {
            erros.push({ chassi: v.chassi, modelo: v.modelo, motivo: "limite-taxa", detalhe: "não consultado — limite de taxa da API FIPE (429)" });
          }
        }
        break;
      }
      for (const v of veiculosGrupo) erros.push({ chassi: v.chassi, modelo: v.modelo, motivo: "erro-api", detalhe });
    }
  }

  const result: BatchResult = {
    timestamp: Date.now(),
    items,
    erros,
    totalGrupos: grupos.size,
    totalVeiculos: veiculos.length,
    persistenciaErro: null,
    interrompidoPorLimite,
  };

  report({
    fase: "concluido",
    atual: grupos.size,
    total: grupos.size,
    mensagem: interrompidoPorLimite
      ? `Interrompido por limite da API FIPE: ${matches} carros com FIPE · ${erros.length} sem match/pendentes`
      : `Pronto: ${matches} carros com FIPE · ${erros.length} sem match`,
    matchesAteAgora: matches,
    errosAteAgora: erros.length,
  });

  // Persiste no Supabase + atualiza cache.
  //
  // Falha aqui NÃO pode ser silenciosa: o caso concreto é a coluna `score` não
  // existir ainda (migration 021 não aplicada) — o PostgREST devolve PGRST204,
  // nada é gravado, e sem esse sinal a UI anunciava "Pronto: N carros com FIPE".
  try {
    await saveBatchToSupabase(result, sb);
    cached = comManuaisDoCache(result);
    loaded = true;
    notify();
  } catch (err) {
    const detalhe = err instanceof Error ? err.message : String(err);
    console.error("Falha ao salvar batch FIPE no Supabase:", err);
    const comErro: BatchResult = {
      ...result,
      persistenciaErro:
        `Os preços NÃO foram salvos no banco — eles valem só nesta aba e se perdem ao recarregar. Detalhe: ${detalhe}`,
    };
    // Cache em memória segue populado (a UI atual continua utilizável), mas o
    // caller é obrigado a exibir `persistenciaErro`.
    cached = comManuaisDoCache(comErro);
    loaded = true;
    notify();
    return comErro;
  }

  return result;
}

/**
 * Lê o batch result do cache em memória (já carregado pelo hook).
 * Retorna null se ainda não carregado ou batch expirado (>7 dias).
 */
export function loadCachedBatch(): BatchResult | null {
  if (!cached) return null;
  if (Date.now() - cached.timestamp > BATCH_TTL_MS) return null;
  return cached;
}

/** Idade do batch em horas (ou null se não houver). */
export function batchIdadeHoras(): number | null {
  const c = loadCachedBatch();
  if (!c) return null;
  return (Date.now() - c.timestamp) / (1000 * 60 * 60);
}

/**
 * Limpa o batch: cache em memória + tabela `fipe_batch`.
 *
 * Deixou de limpar o cache FIPE do localStorage, e isso é uma mudança
 * deliberada. Aquela chamada existia porque o cache antigo tinha TTL de 30 dias
 * e chave SEM referência: rodar o batch de novo devolvia as mesmas listas e os
 * mesmos matches errados, então só nuking resolvia.
 *
 * Com as chaves por referência isso se inverteu. O valor de uma referência
 * fechada é imutável — re-buscar devolve exatamente o mesmo número. Limpar
 * passou a custar milhares de requisições contra uma API gratuita (com risco
 * real de 429 no meio da rodada, que vira `erro-api` em dezenas de chassis) em
 * troca de zero correção. A virada de mês já invalida o que precisa ser
 * invalidado, sozinha, porque as chaves novas dão miss.
 *
 * `clearFipeLocalCache()` continua exportado pra uso excepcional (resposta
 * corrompida da API, depuração).
 */
export function clearBatch(): void {
  // Overrides manuais sobrevivem à limpeza (o banco também os preserva — `clearBatchSupabase`).
  const manuais = manuaisDoCache();
  cached =
    manuais.size > 0
      ? { timestamp: Date.now(), items: Object.fromEntries(manuais), erros: [], totalGrupos: 0, totalVeiculos: manuais.size, persistenciaErro: null }
      : null;
  loaded = true;
  notify();
  clearBatchSupabase().catch((err) => console.warn("Falha ao limpar batch FIPE no Supabase:", err));
}

/**
 * Atualiza/insere um item no batch FIPE em memória + Supabase + dispara evento.
 *
 * Usado quando o usuário corrige manualmente o match FIPE de um carro pelo
 * `FipeReviewDrawer` — precisa propagar pro `useFipeBatch` em tempo real
 * pra que `usePrecificacao` recalcule o diagnóstico com o novo preço.
 *
 * Retorna `true` se a persistência no Supabase teve sucesso, `false` caso contrário.
 * O cache em memória é sempre atualizado (UI reage instantaneamente), mas o caller
 * deve checar o retorno pra alertar o usuário se o Supabase falhou — senão o override
 * existe só na aba atual e se perde no próximo reload.
 */
export async function upsertBatchItem(item: BatchFipeItem): Promise<boolean> {
  return (await gravarItemManual(item)) === "ok";
}

/** Resultado de gravar um override: `sem-permissao` = o banco recusou por RLS/grant. */
export type ResultadoGravacaoFipe = "ok" | "sem-permissao" | "falhou";

/**
 * `upsertBatchItem` com o motivo da falha. Sem permissão (RLS), o update otimista do cache é
 * DESFEITO — o valor não pode ficar aparecendo como se valesse. Outras falhas mantêm o cache
 * e o chassi "dirty" (comportamento histórico: o badge avisa que é só desta aba).
 */
export async function gravarItemManual(item: BatchFipeItem, sb?: SupabaseClient): Promise<ResultadoGravacaoFipe> {
  const now = Date.now();
  item = { ...item, atualizadoEm: item.atualizadoEm ?? new Date(now).toISOString() };
  const anterior = cached?.items[item.chassi];
  const totalAnterior = cached?.totalVeiculos ?? 0;
  if (cached) {
    // NÃO mexe em `cached.timestamp`: rejuvenescer o batch inteiro a cada override
    // manual fazia o TTL de 7 dias nunca vencer, então um match errado nunca expirava.
    // A frescura de cada linha vive no `atualizado_em` dela no Supabase.
    cached = {
      ...cached,
      items: { ...cached.items, [item.chassi]: item },
      totalVeiculos: anterior ? cached.totalVeiculos : cached.totalVeiculos + 1,
    };
  } else {
    cached = {
      timestamp: now,
      items: { [item.chassi]: item },
      erros: [],
      totalGrupos: 0,
      totalVeiculos: 1,
      persistenciaErro: null,
    };
  }
  loaded = true;
  notify();

  // B.2b-F12: marca como dirty ANTES do await — cobre o caso do await rejeitar.
  // Só remove quando o Supabase confirmar persistência.
  chassisDirty.add(item.chassi);
  notifyDirty();

  try {
    await saveBatchToSupabase({
      timestamp: now,
      items: { [item.chassi]: item },
      erros: [],
      totalGrupos: 0,
      totalVeiculos: 1,
      persistenciaErro: null,
    }, sb);
    chassisDirty.delete(item.chassi);
    notifyDirty();
    return "ok";
  } catch (err) {
    console.error("Falha ao persistir match FIPE manual no Supabase:", err);
    if (err instanceof FipeSemPermissaoError) {
      desfazerOtimista(item.chassi, anterior, totalAnterior);
      return "sem-permissao";
    }
    // Mantém dirty — UI vai mostrar badge persistente até o usuário recarregar.
    return "falhou";
  }
}

/** Devolve o cache ao item que existia antes do update otimista (ou remove, se não havia). */
function desfazerOtimista(chassi: string, anterior: BatchFipeItem | undefined, totalAnterior: number): void {
  if (cached) {
    const items = { ...cached.items };
    if (anterior) items[chassi] = anterior;
    else delete items[chassi];
    cached = { ...cached, items, totalVeiculos: totalAnterior };
  }
  chassisDirty.delete(chassi);
  notify();
  notifyDirty();
}

/** Relê o batch inteiro do banco para o cache (descarta o que a aba acha que sabe). */
export async function recarregarBatch(): Promise<BatchResult | null> {
  loaded = false;
  loadingPromise = null;
  return ensureBatchLoaded();
}

/**
 * Grava o valor FIPE DIGITADO de um carro (grade do relatório). Vale para o site todo:
 * Estoque, relatórios, Excel — e o sync não sobrescreve nem rebaixa (`SCORE_MANUAL`).
 */
export async function definirFipeDigitada(chassi: string, preco: number, autor: string | null): Promise<ResultadoGravacaoFipe> {
  return gravarItemManual(itemFipeDigitada(chassi, preco, autor, new Date()));
}

/**
 * Apaga o override manual do carro (digitado ou escolhido no drawer) e o devolve ao fluxo
 * automático: sem linha no banco, o sync roda o matcher de novo na próxima rodada.
 *
 * `"nada"` = o banco não apagou nenhuma linha (já não era manual, ou a RLS filtrou o DELETE
 * sem erro): o cache é RELIDO do banco em vez de fingir que apagou. Lança
 * `FipeSemPermissaoError` (ou erro genérico) se o banco recusar; o cache não é mexido.
 */
export async function voltarFipeAutomatica(chassi: string, sb?: SupabaseClient): Promise<"apagado" | "nada"> {
  const n = await apagarFipeManualSupabase(chassi, sb);
  if (n === 0) {
    await recarregarBatch();
    return "nada";
  }
  if (cached && cached.items[chassi] && ehFipeManual(cached.items[chassi])) {
    const items = { ...cached.items };
    delete items[chassi];
    cached = { ...cached, items, totalVeiculos: Math.max(0, cached.totalVeiculos - 1) };
  }
  chassisDirty.delete(chassi);
  notify();
  notifyDirty();
  return "apagado";
}
