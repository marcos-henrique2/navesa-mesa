"use client";

import { useEffect, type ReactNode } from "react";
import { getSupabase } from "@/lib/data/supabase";
import { useInventoryStore, type LojaInfo, type VendedorInfo, type LoadingState } from "./inventoryStore";
import { urlLoginAposSaida } from "./sessao-inventario";

export type { LojaInfo, VendedorInfo, LoadingState };

export function InventoryProvider({ children }: { children: ReactNode }) {
  // A carga é disparada pela sessão, não pela montagem: INITIAL_SESSION (página
  // aberta já logada) e SIGNED_IN (login feito no /login, que navega no client sem
  // remontar este provider). SIGNED_OUT limpa os dados da sessão anterior e
  // manda pro /login?next=<rota> (sessão expirada não fica no skeleton eterno).
  // É a ÚNICA escuta de auth do app no browser — o menu do usuário lê o e-mail daqui.
  useEffect(() => {
    const { data: sub } = getSupabase().auth.onAuthStateChange((evento, sessao) => {
      const usuario = sessao?.user ? { id: sessao.user.id, email: sessao.user.email ?? null } : null;
      // Nada de chamada ao Supabase DENTRO do callback (roda segurando o lock do
      // auth → deadlock no getSession do load). Adia pro próximo tick.
      setTimeout(() => {
        useInventoryStore.getState().aoMudarSessao(evento, usuario);
        if (evento === "SIGNED_OUT") {
          // Navegação completa: descarta qualquer estado em memória da sessão encerrada.
          const destino = urlLoginAposSaida(window.location.pathname, window.location.search);
          if (destino) window.location.replace(destino);
        }
      }, 0);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  return <>{children}</>;
}

export function useInventory() {
  return useInventoryStore();
}

export function nomeVendedor(codigo: string | null | undefined, vendedores: Record<string, VendedorInfo>): string {
  if (!codigo) return "—";
  const v = vendedores[codigo];
  return v?.nome?.trim() || codigo;
}

export function nomeOuCodigo(lojas: Record<number, LojaInfo>, cod: number): string {
  const nome = lojas[cod]?.nome?.trim();
  return nome ? nome : `Loja ${cod}`;
}
export type InventoryState = ReturnType<typeof useInventory>;
