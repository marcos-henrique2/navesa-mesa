"use client";

import { useLayoutEffect, useRef, useState } from "react";

/** Largura do contêiner do gráfico (ResizeObserver). Resize redesenha sem animar. */
export function useLargura<E extends HTMLElement>(inicial = 640) {
  const ref = useRef<E | null>(null);
  const [largura, setLargura] = useState(inicial);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver((entradas) => {
      const w = Math.round(entradas[0]?.contentRect.width ?? 0);
      if (w > 0) setLargura(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, largura };
}
