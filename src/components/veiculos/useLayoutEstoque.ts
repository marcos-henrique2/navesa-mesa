"use client";

import { useCallback, useSyncExternalStore } from "react";
import {
  CHAVE_LAYOUT_ESTOQUE,
  envForcaLayoutAnterior,
  lerPreferenciaLayout,
  resolverLayoutEstoque,
  type LayoutEstoque,
} from "@/lib/veiculos/layout-estoque";

/** Lido no build (NEXT_PUBLIC). Ligada = todo mundo no layout anterior. */
const FORCADO_POR_ENV = envForcaLayoutAnterior(process.env.NEXT_PUBLIC_ESTOQUE_LAYOUT_ANTIGO);

const EVENTO = "navesa-mesa:estoque-layout";

function assinar(aoMudar: () => void): () => void {
  const aoStorage = (e: StorageEvent) => {
    if (e.key === CHAVE_LAYOUT_ESTOQUE) aoMudar();
  };
  window.addEventListener("storage", aoStorage);
  window.addEventListener(EVENTO, aoMudar);
  return () => {
    window.removeEventListener("storage", aoStorage);
    window.removeEventListener(EVENTO, aoMudar);
  };
}

function lerRaw(): string | null {
  try {
    return window.localStorage.getItem(CHAVE_LAYOUT_ESTOQUE);
  } catch {
    return null;
  }
}

/**
 * Layout do Estoque (chave de reversão "Voltar ao layout anterior"). A preferência fica no
 * localStorage do navegador (por pessoa/máquina) e vale entre sessões; a variável
 * `NEXT_PUBLIC_ESTOQUE_LAYOUT_ANTIGO` força o anterior para todos. No servidor, layout novo
 * (a tabela só aparece depois da hidratação do inventário, então não há troca visível).
 */
export function useLayoutEstoque(): {
  layout: LayoutEstoque;
  forcadoPorEnv: boolean;
  definir: (l: LayoutEstoque) => void;
} {
  const raw = useSyncExternalStore(assinar, lerRaw, () => null);
  const layout = resolverLayoutEstoque({ forcadoPorEnv: FORCADO_POR_ENV, preferencia: lerPreferenciaLayout(raw) });

  const definir = useCallback((l: LayoutEstoque) => {
    try {
      window.localStorage.setItem(CHAVE_LAYOUT_ESTOQUE, l);
    } catch {
      // localStorage bloqueado (modo privado restrito): a troca não acontece, mas a tela segue.
    }
    window.dispatchEvent(new Event(EVENTO));
  }, []);

  return { layout, forcadoPorEnv: FORCADO_POR_ENV, definir };
}
