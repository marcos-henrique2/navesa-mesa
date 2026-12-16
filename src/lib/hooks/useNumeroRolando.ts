"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  CHAVE_VISTOS,
  ehPrimeiraVisita,
  inicioDaRolagem,
  marcarVista,
  valorNoInstante,
} from "@/lib/ui/numero-rolando";

/**
 * Número que rola até o valor (rAF, sem biblioteca). Escreve direto no nó de texto que o
 * React já renderizou com o valor final, então o HTML do servidor, o print e o leitor de tela
 * sempre têm o número certo; a rolagem é só a pintura entre um valor e outro.
 *
 * - `contarDoZero`: conta a partir de 0 na montagem (use `usePrimeiraVisita` da tela).
 * - Troca de valor depois disso: rola do antigo para o novo.
 * - `prefers-reduced-motion`: mostra o valor direto.
 */
export function useNumeroRolando<E extends HTMLElement = HTMLSpanElement>({
  valor,
  formatar,
  contarDoZero = false,
  duracaoMs = 450,
}: {
  valor: number;
  formatar: (n: number) => string;
  contarDoZero?: boolean;
  duracaoMs?: number;
}) {
  const ref = useRef<E | null>(null);
  const anterior = useRef<number | null>(null);
  const formatarRef = useRef(formatar);
  const contarDoZeroRef = useRef(contarDoZero);

  useLayoutEffect(() => {
    formatarRef.current = formatar;
  });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fmt = formatarRef.current;
    const reduzir = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const de = inicioDaRolagem({
      anterior: anterior.current,
      atual: valor,
      primeiraVisita: contarDoZeroRef.current,
      reduzirMovimento: reduzir,
    });
    anterior.current = valor;
    if (de == null) {
      // A limpeza da rolagem anterior pode ter escrito o valor antigo: garante o atual.
      escrever(el, fmt(valor));
      return;
    }

    let raf = 0;
    const t0 = performance.now();
    const passo = (t: number) => {
      const decorrido = t - t0;
      escrever(el, fmt(valorNoInstante(de, valor, decorrido, duracaoMs)));
      if (decorrido < duracaoMs) raf = requestAnimationFrame(passo);
    };
    escrever(el, fmt(de));
    raf = requestAnimationFrame(passo);
    return () => {
      cancelAnimationFrame(raf);
      escrever(el, fmt(valor));
    };
  }, [valor, duracaoMs]);

  return ref;
}

/**
 * A tela está sendo vista pela 1ª vez nesta sessão do navegador? Lê uma vez na montagem e
 * marca como vista. Voltar à tela na mesma sessão devolve `false` (não reanima).
 */
export function usePrimeiraVisita(tela: string): boolean {
  const [primeira] = useState(() => {
    if (typeof window === "undefined") return false;
    try {
      return ehPrimeiraVisita(sessionStorage.getItem(CHAVE_VISTOS), tela);
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      sessionStorage.setItem(CHAVE_VISTOS, marcarVista(sessionStorage.getItem(CHAVE_VISTOS), tela));
    } catch {}
  }, [tela]);
  return primeira;
}

/** Troca o texto no MESMO nó que o React criou (trocar `textContent` o desligaria do React). */
function escrever(el: HTMLElement, texto: string) {
  const no = el.firstChild;
  if (no && no.nodeType === Node.TEXT_NODE) no.nodeValue = texto;
  else el.textContent = texto;
}
