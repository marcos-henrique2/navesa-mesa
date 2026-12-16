"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { easeOutCubic, interpolarMapa } from "@/lib/graficos/escala";

/**
 * Último valor desenhado de cada gráfico (por `id`), na sessão da página. Voltar à aba ou
 * remontar o gráfico NÃO o faz crescer de novo: ele parte do que já mostrou.
 */
const memoria = new Map<string, Map<string, number>>();

function assinaturaDe(m: ReadonlyMap<string, number>): string {
  let s = "";
  for (const [k, v] of m) s += `${k}=${v};`;
  return s;
}

function assinarMovimento(cb: () => void): () => void {
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}

/** `true` com "menos movimento" ligado no sistema (no servidor: `true`, nada anima). */
export function useMenosMovimentoGrafico(): boolean {
  return useSyncExternalStore(
    assinarMovimento,
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => true,
  );
}

/**
 * Valores animados de um gráfico (`tw()` do protótipo, em React):
 * - 1ª exibição na sessão: crescem a partir de `inicio` (ou do zero) em 400 ms;
 * - depois, quando o dado muda (mês, recorte): vão do valor antigo ao novo em 300 ms —
 *   nunca recomeçam do zero;
 * - resize não anima (o valor não muda, só a geometria);
 * - menos movimento: valor final direto.
 */
export function useTransicaoValores(
  id: string,
  alvo: ReadonlyMap<string, number>,
  inicio?: ReadonlyMap<string, number>,
): ReadonlyMap<string, number> {
  const reduzir = useMenosMovimentoGrafico();
  const assinatura = assinaturaDe(alvo);
  const [atual, setAtual] = useState<ReadonlyMap<string, number>>(() => memoria.get(id) ?? inicio ?? new Map());
  const exibidoRef = useRef(atual);
  const alvoRef = useRef(alvo);
  const inicioRef = useRef(inicio);

  useEffect(() => {
    exibidoRef.current = atual;
  });
  useEffect(() => {
    alvoRef.current = alvo;
    inicioRef.current = inicio;
  });

  useEffect(() => {
    const destino = alvoRef.current;
    const primeira = !memoria.has(id);
    const de = exibidoRef.current.size > 0 ? exibidoRef.current : (inicioRef.current ?? new Map<string, number>());
    memoria.set(id, new Map(destino));
    if (reduzir) return;
    const dur = primeira ? 400 : 300;
    let raf = 0;
    const t0 = performance.now();
    const passo = (t: number) => {
      const p = easeOutCubic((t - t0) / dur);
      setAtual(p >= 1 ? destino : interpolarMapa(de, destino, p));
      if (p < 1) raf = requestAnimationFrame(passo);
    };
    raf = requestAnimationFrame(passo);
    return () => cancelAnimationFrame(raf);
  }, [id, assinatura, reduzir]);

  return reduzir ? alvo : atual;
}
