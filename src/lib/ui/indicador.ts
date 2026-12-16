/**
 * Indicador deslizante (pílula do menu, segmentado, chips, barrinha das abas) — regras puras,
 * sem DOM nem React, para o hook `useIndicadorDeslizante` e para teste.
 *
 * Tradução do `slide()` do protótipo aprovado: o indicador é um elemento absoluto dentro do
 * grupo; a posição vem do `offsetLeft/offsetTop` e do tamanho do item ativo.
 */

export type MedidaItem = { left: number; top: number; width: number; height: number };

/** `pilula` cobre o item inteiro; `barra` é a linha de baixo das abas (só largura e X). */
export type FormaIndicador = "pilula" | "barra";

export type EstiloIndicador = {
  transform: string;
  width: string;
  height?: string;
  opacity: string;
};

/** Estilo inline do indicador. Sem item ativo (ex.: rota fora do menu) o indicador some. */
export function estiloIndicador(medida: MedidaItem | null, forma: FormaIndicador): EstiloIndicador {
  if (!medida || medida.width <= 0) return { transform: "translate(0px, 0px)", width: "0px", opacity: "0" };
  if (forma === "barra") {
    return { transform: `translateX(${medida.left}px)`, width: `${medida.width}px`, opacity: "1" };
  }
  return {
    transform: `translate(${medida.left}px, ${medida.top}px)`,
    width: `${medida.width}px`,
    height: `${medida.height}px`,
    opacity: "1",
  };
}

/**
 * O indicador deve pular para o lugar, sem deslizar? Desliza só quando o item ativo muda por
 * ação da pessoa (clique/teclado) depois de já estar posicionado. Na montagem, no resize, ao
 * recolher o menu e na navegação pelo Ctrl+K ele aparece direto no lugar.
 */
export function deveSerSeco(opts: {
  jaPosicionado: boolean;
  motivo: "ativo" | "resize";
  navegacaoSeca: boolean;
}): boolean {
  return !opts.jaPosicionado || opts.motivo === "resize" || opts.navegacaoSeca;
}

/*
 * Navegação "seca" (Ctrl+K): o CommandPalette marca antes do router.push e o menu consome ao
 * reposicionar a pílula. Vale por pouco tempo, para não "vazar" para um clique bem depois.
 */
const VALIDADE_NAVEGACAO_SECA_MS = 4000;
let navegacaoSecaAte = 0;

export function marcarNavegacaoSeca(agora: number = Date.now()): void {
  navegacaoSecaAte = agora + VALIDADE_NAVEGACAO_SECA_MS;
}

/** Lê e limpa a marca. Só o primeiro reposicionamento depois do Ctrl+K sai seco. */
export function consumirNavegacaoSeca(agora: number = Date.now()): boolean {
  const seca = agora <= navegacaoSecaAte;
  navegacaoSecaAte = 0;
  return seca;
}
