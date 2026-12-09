"use client";

import { useCallback, useEffect, useState } from "react";
import { carregarItens, carregarRodada, carregarVigentes, type RodadaCompleta } from "@/lib/mesa/queries";
import type { DecisaoVigente, ItemRodada } from "@/lib/mesa/tipos";

export type DadosRodada = RodadaCompleta & {
  itens: ItemRodada[];
  vigentes: Map<number, DecisaoVigente>;
};

export type EstadoRodada =
  | { fase: "carregando" }
  | { fase: "erro"; mensagem: string }
  | { fase: "nao_existe" }
  | { fase: "ok"; dados: DadosRodada };

/** Carrega rodada (resumo + def), itens do snapshot e decisões vigentes. */
export function useRodada(numero: number | null) {
  const [estado, setEstado] = useState<EstadoRodada>({ fase: "carregando" });

  const recarregar = useCallback(async () => {
    if (numero == null) {
      setEstado({ fase: "nao_existe" });
      return;
    }
    try {
      const r = await carregarRodada(numero);
      if (!r) {
        setEstado({ fase: "nao_existe" });
        return;
      }
      const [itens, vigentes] = await Promise.all([carregarItens(r.resumo.id), carregarVigentes(r.resumo.id)]);
      setEstado({ fase: "ok", dados: { ...r, itens, vigentes } });
    } catch (e) {
      setEstado({ fase: "erro", mensagem: e instanceof Error ? e.message : "erro desconhecido" });
    }
  }, [numero]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial async via Supabase (mesmo padrão do RepassesLista)
    void recarregar();
  }, [recarregar]);

  return { estado, recarregar };
}
