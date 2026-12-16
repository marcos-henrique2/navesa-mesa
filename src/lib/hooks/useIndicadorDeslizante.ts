"use client";

import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import {
  consumirNavegacaoSeca,
  deveSerSeco,
  estiloIndicador,
  type FormaIndicador,
} from "@/lib/ui/indicador";

/**
 * Indicador deslizante do item ativo (menu lateral, segmentado, chips, abas), sem biblioteca:
 * um elemento absoluto dentro do grupo recebe `transform`/`width`/`height` do item ativo e a
 * transição de CSS faz o deslize (classe `indicador-deslizante` em globals.css).
 *
 * - Desliza só quando `chave` (o valor ativo) muda depois da montagem.
 * - Montagem, resize do grupo (menu recolhendo, janela, fonte carregando) e navegação pelo
 *   Ctrl+K (`consumirSeca`) posicionam "seco", sem animar.
 * - `prefers-reduced-motion`: o CSS zera a transição; o hook não precisa saber.
 *
 * O grupo precisa ser `position: relative` (o indicador se ancora nele) e o item ativo é achado
 * por `seletorAtivo` dentro dele.
 */
export function useIndicadorDeslizante<G extends HTMLElement = HTMLElement>({
  chave,
  seletorAtivo,
  forma = "pilula",
  consumirSeca = false,
}: {
  /** Muda quando o item ativo muda (valor selecionado, rota…). */
  chave: string;
  /** Seletor do item ativo dentro do grupo, ex.: `[aria-current="page"]`. */
  seletorAtivo: string;
  forma?: FormaIndicador;
  /** Menu principal: respeita a marca de navegação seca do Ctrl+K. */
  consumirSeca?: boolean;
}) {
  const grupoRef = useRef<G | null>(null);
  const indicadorRef = useRef<HTMLSpanElement | null>(null);
  const posicionado = useRef(false);

  const posicionar = useCallback(
    (motivo: "ativo" | "resize") => {
      const grupo = grupoRef.current;
      const ind = indicadorRef.current;
      if (!grupo || !ind) return;
      const ativo = grupo.querySelector<HTMLElement>(seletorAtivo);
      const medida = ativo ? medirDentroDoGrupo(grupo, ativo) : null;
      const navegacaoSeca = consumirSeca && motivo === "ativo" ? consumirNavegacaoSeca() : false;
      const seco = deveSerSeco({ jaPosicionado: posicionado.current, motivo, navegacaoSeca });

      if (seco) ind.dataset.seco = "";
      const estilo = estiloIndicador(medida, forma);
      ind.style.transform = estilo.transform;
      ind.style.width = estilo.width;
      if (estilo.height) ind.style.height = estilo.height;
      ind.style.opacity = estilo.opacity;
      if (seco) {
        // Força o layout com a transição desligada antes de religá-la.
        void ind.offsetWidth;
        delete ind.dataset.seco;
      }
      if (medida) {
        posicionado.current = true;
        // Até aqui o item ativo pinta o próprio fundo (HTML do servidor, antes do JS); a partir
        // daqui quem pinta é o indicador. Ver `[[data-indicador-pronto]_&]` nos componentes.
        grupo.dataset.indicadorPronto = "";
      }
    },
    [seletorAtivo, forma, consumirSeca],
  );

  useLayoutEffect(() => {
    posicionar("ativo");
  }, [chave, posicionar]);

  useEffect(() => {
    const grupo = grupoRef.current;
    if (!grupo) return;
    const ro = new ResizeObserver(() => posicionar("resize"));
    ro.observe(grupo);
    // Itens também: um contador que muda de "9" para "10" alarga o item sem mudar o grupo.
    // O próprio indicador fica de fora: durante o deslize a largura/altura dele muda a cada
    // quadro, e observá-lo dispararia um reposicionamento "seco" que corta a animação.
    for (const filho of Array.from(grupo.children)) if (filho !== indicadorRef.current) ro.observe(filho);
    // A Plus Jakarta chega depois do 1º layout e muda a largura dos itens.
    let vivo = true;
    document.fonts?.ready.then(() => {
      if (vivo) posicionar("resize");
    });
    return () => {
      vivo = false;
      ro.disconnect();
    };
  }, [posicionar]);

  return { grupoRef, indicadorRef, reposicionar: posicionar };
}

/**
 * Posição do item em relação à caixa do grupo (onde o indicador absoluto se ancora). Por
 * retângulos e não por `offsetLeft`, porque o item pode estar dentro de um wrapper posicionado
 * (ex.: Tooltip no menu recolhido). Soma a rolagem do grupo (abas roláveis no celular).
 */
function medirDentroDoGrupo(grupo: HTMLElement, item: HTMLElement) {
  const g = grupo.getBoundingClientRect();
  const r = item.getBoundingClientRect();
  return {
    left: r.left - g.left - grupo.clientLeft + grupo.scrollLeft,
    top: r.top - g.top - grupo.clientTop + grupo.scrollTop,
    width: r.width,
    height: r.height,
  };
}
