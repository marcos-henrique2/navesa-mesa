/**
 * Layout do Estoque (/veiculos): "novo" (repaginada) ou "anterior" (arrumação de antes, já
 * com as cores e a fonte novas). Regras puras, sem DOM nem React — o hook
 * `useLayoutEstoque` só lê/grava a preferência e chama estas funções.
 *
 * Chave de reversão (sai no PR 4c, 1–2 semanas depois):
 * - Por usuário: `localStorage["navesa-mesa:estoque-layout"] = "anterior" | "novo"`.
 * - Para todos: `NEXT_PUBLIC_ESTOQUE_LAYOUT_ANTIGO=1` força o anterior (a preferência do
 *   usuário é ignorada enquanto a variável estiver ligada). Variável NEXT_PUBLIC entra no
 *   build: trocar exige redeploy, sem código novo.
 *
 * Nada de cálculo aqui: os valores dos cards vêm prontos de `useVeiculosTable().kpis`.
 */

export type LayoutEstoque = "novo" | "anterior";

/** Mesmo valor de `useVeiculosTable` (`veiculos:statusFiltro`). */
export type SituacaoEstoque = "all" | "real" | "prep";

export const CHAVE_LAYOUT_ESTOQUE = "navesa-mesa:estoque-layout";

const VALORES_LIGADO = new Set(["1", "true", "sim", "anterior", "antigo"]);

/** A variável de ambiente força o layout anterior? Vazio/ausente/"0"/"false" = não. */
export function envForcaLayoutAnterior(valor: string | undefined | null): boolean {
  if (!valor) return false;
  return VALORES_LIGADO.has(valor.trim().toLowerCase());
}

/** Lê o valor bruto do localStorage. Qualquer coisa fora do esperado = sem preferência. */
export function lerPreferenciaLayout(raw: string | null | undefined): LayoutEstoque | null {
  return raw === "anterior" || raw === "novo" ? raw : null;
}

/** A variável manda; depois a preferência da pessoa; sem nada, o layout novo. */
export function resolverLayoutEstoque(opts: {
  forcadoPorEnv: boolean;
  preferencia: LayoutEstoque | null;
}): LayoutEstoque {
  if (opts.forcadoPorEnv) return "anterior";
  return opts.preferencia ?? "novo";
}

/**
 * Ordem dos cards de total. No novo segue a ordem dos botões de cima (Tudo → Só estoque real
 * → Só preparação): Total primeiro. No anterior, a de antes: Real → Preparação → Total.
 */
export function ordemCardsEstoque(layout: LayoutEstoque): readonly SituacaoEstoque[] {
  return layout === "novo" ? ["all", "real", "prep"] : ["real", "prep", "all"];
}

/** Rótulo do card. O anterior mantém o texto de antes, com as palavras em caixa alta. */
export function rotuloCardEstoque(situacao: SituacaoEstoque, layout: LayoutEstoque): string {
  if (layout === "anterior") {
    return { all: "TOTAL (custo de fábrica)", real: "Estoque REAL (custo)", prep: "Em PREPARAÇÃO (custo)" }[situacao];
  }
  return { all: "Total (custo de fábrica)", real: "Estoque real (custo)", prep: "Em preparação (custo)" }[situacao];
}

export type KpisEstoque = {
  realQt: number;
  prepQt: number;
  realRs: number;
  prepRs: number;
  totalQt: number;
  totalRs: number;
};

/** Valor (R$) e quantidade de cada card — só escolhe o campo, não recalcula nada. */
export function valoresCardEstoque(situacao: SituacaoEstoque, kpis: KpisEstoque): { rs: number; qt: number } {
  if (situacao === "real") return { rs: kpis.realRs, qt: kpis.realQt };
  if (situacao === "prep") return { rs: kpis.prepRs, qt: kpis.prepQt };
  return { rs: kpis.totalRs, qt: kpis.totalQt };
}

/** Linha de apoio, igual à de antes: "190 carros" / "24 em preparação". */
export function apoioCardEstoque(situacao: SituacaoEstoque, qtFormatada: string): string {
  return situacao === "prep" ? `${qtFormatada} em preparação` : `${qtFormatada} carros`;
}

/** Dica do card clicável no layout novo. */
export function dicaCardEstoque(situacao: SituacaoEstoque, ativo: boolean): string {
  if (ativo) return "Visão atual";
  return { all: "Mostrar tudo", real: "Mostrar só estoque real", prep: "Mostrar só preparação" }[situacao];
}
