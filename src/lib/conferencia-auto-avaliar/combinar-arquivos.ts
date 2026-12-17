/**
 * Combinação dos arquivos da Conferência Auto Avaliar (Listagem de Anúncios, Resultados
 * Gerenciais e Veículos Disponíveis), em qualquer combinação, e o "adicionar o que falta".
 *
 * 100% PURO: recebe as partes já lidas pelo parser (sem bytes), sem I/O.
 */

import type { AnuncioLido, MetaFonteAA } from "@/lib/auto-avaliar/anuncios/tipos";
import {
  juntarAnuncios,
  juntarDisponiveis,
  type DisponiveisLidos,
  type ParteArquivoAA,
} from "@/lib/parsers/auto-avaliar-anuncios-xlsx";

/**
 * "Adicionar o que falta" (CA10): se TODOS os arquivos novos são de tipos que a conferência
 * anterior ainda não tem (e não se repetem entre si), eles se somam a ela; senão a conferência
 * recomeça só com os novos. Sem conferência anterior, valem os novos.
 */
export function combinarPartes(
  anteriores: ReadonlyArray<ParteArquivoAA> | null,
  novas: ReadonlyArray<ParteArquivoAA>,
): ParteArquivoAA[] {
  if (!anteriores) return [...novas];
  const jaTem = new Set(anteriores.map((p) => p.tipo));
  const tiposNovos = novas.map((p) => p.tipo);
  const soma = new Set(tiposNovos).size === tiposNovos.length && tiposNovos.every((t) => !jaTem.has(t));
  return soma ? [...anteriores, ...novas] : [...novas];
}

/**
 * Que arquivos a conferência tem, para o selo e os avisos:
 *  - `completa`: Listagem + Resultados (com ou sem Disponíveis);
 *  - `listagem_disponiveis`: o par do dia a dia (Marcos, 17/12/2026) — não é "parcial";
 *  - `parcial`: falta um dos dois de anúncios e não é o par acima (ex.: só Resultados);
 *  - `so_disponiveis`: só o arquivo de Veículos Disponíveis.
 */
export type ComposicaoAA = "completa" | "listagem_disponiveis" | "parcial" | "so_disponiveis";

export type FonteExportacoesAA = {
  partes: ParteArquivoAA[];
  anuncios: AnuncioLido[];
  meta: MetaFonteAA;
  /** Veio a Listagem e/ou os Resultados (sem eles, só o painel e o quadro dos Disponíveis). */
  temAnuncios: boolean;
  disponiveis: DisponiveisLidos | null;
  composicao: ComposicaoAA;
};

export function montarFonteExportacoes(partes: ReadonlyArray<ParteArquivoAA>): FonteExportacoesAA {
  const parse = juntarAnuncios(partes);
  const disponiveis = juntarDisponiveis(partes);
  const temAnuncios = partes.some((p) => p.tipo !== "disponiveis");
  const composicao: ComposicaoAA = !temAnuncios
    ? "so_disponiveis"
    : parse.meta.falta === null
      ? "completa"
      : parse.meta.falta === "resultados" && disponiveis
        ? "listagem_disponiveis"
        : "parcial";
  return { partes: [...partes], anuncios: parse.anuncios, meta: parse.meta, temAnuncios, disponiveis, composicao };
}
