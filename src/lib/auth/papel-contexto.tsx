"use client";

/**
 * Papel do usuário no browser, para decidir o que MOSTRAR (menu, botões de edição).
 * O valor vem do root layout (servidor, `lerPapelDaSessao`), então o HTML do SSR já sai
 * sem os controles de edição para o vendedor: sem flash nem hydration mismatch.
 *
 * Não é autorização: o RLS (059) barra as escritas de qualquer jeito. Esconder aqui é para
 * o vendedor (somente leitura, decisões D5/D6) não ver botão que daria erro.
 */
import { createContext, useContext } from "react";
import { podeEditar, type Papel } from "@/lib/auth/rotas";

const PapelContexto = createContext<Papel | null>(null);

export function PapelProvider({ papel, children }: { papel: Papel | null; children: React.ReactNode }) {
  return <PapelContexto.Provider value={papel}>{children}</PapelContexto.Provider>;
}

export function usePapel(): Papel | null {
  return useContext(PapelContexto);
}

/** Pode gravar (editar, importar, apagar, disparar FIPE)? Hoje só o admin. */
export function usePodeEditar(): boolean {
  return podeEditar(useContext(PapelContexto));
}
