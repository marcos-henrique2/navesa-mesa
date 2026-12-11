/**
 * "Salvar como relatório…" (PURO): do que está no modal do Estoque para a definição salva.
 * Colunas em branco com nome viram preenchíveis, com o tipo escolhido no passo de salvar
 * (sem escolha = sugestão pelo nome); a ordem do modal vale ("branco:<i>" → "pre:<i>").
 */
import type { ColunaKey } from "@/lib/export/colunas-estoque";
import type { ColunaBranco } from "@/lib/export/colunas-branco";
import type { FiltroSalvo } from "@/lib/relatorios/filtro-salvo";
import {
  criarDefinicao,
  sugerirFormato,
  type DefinicaoRelatorio,
  type FormatoPreenchivel,
  type ModoRelatorio,
} from "@/lib/relatorios/definicao";

export function colunasBrancoNomeadas(colunasBranco: readonly ColunaBranco[]): ColunaBranco[] {
  return colunasBranco.filter((c) => c.nome.trim() !== "");
}

export function formatoEscolhido(c: ColunaBranco, formatos: Readonly<Record<string, FormatoPreenchivel>>): FormatoPreenchivel {
  return formatos[c.id] ?? sugerirFormato(c.nome);
}

export function definicaoDoModal(p: {
  colunasCatalogo: readonly ColunaKey[];
  colunasBranco: readonly ColunaBranco[];
  formatos: Readonly<Record<string, FormatoPreenchivel>>;
  /** Tokens do modal: "col:<key>" / "branco:<i>" (índice entre as brancas com nome). */
  ordem: readonly string[];
  filtro: FiltroSalvo;
  modo: ModoRelatorio;
  gerarId: () => string;
}): DefinicaoRelatorio {
  const nomeados = colunasBrancoNomeadas(p.colunasBranco);
  return criarDefinicao({
    colunasCatalogo: p.colunasCatalogo,
    preenchiveis: nomeados.map((c) => ({ label: c.nome.trim(), formato: formatoEscolhido(c, p.formatos) })),
    ordem: p.ordem.map((t) => (t.startsWith("branco:") ? `pre:${t.slice(7)}` : t)),
    filtro: p.filtro,
    modo: p.modo,
    gerarId: p.gerarId,
  });
}
