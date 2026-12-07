"use client";

/**
 * Wrapper client da página /veiculos.
 *
 * Guarda o estado leve "modo prioridade Ford ativo" (sem URL params — não
 * persiste, é por sessão e dispensável). O chip "Ford: N subprecificados" da
 * faixa "Saúde dos dados" (dentro da tabela) dispara `handleAtivarFiltro`.
 */

import { useCallback, useState } from "react";
import { VeiculosTable, type FiltrosPrioridade } from "./VeiculosTable";

export function VeiculosClient() {
  // Nonce muda a cada clique pra forçar re-aplicação mesmo se o user já estava lá
  const [filtrosPrioridade, setFiltrosPrioridade] = useState<FiltrosPrioridade | null>(null);

  const handleAtivarFiltro = useCallback((codsLoja: number[]) => {
    setFiltrosPrioridade({
      codsLoja,
      statusAtencao: true,
      nonce: Date.now(),
    });
  }, []);

  return <VeiculosTable filtrosPrioridade={filtrosPrioridade} onAtivarPrioridadeFord={handleAtivarFiltro} />;
}
