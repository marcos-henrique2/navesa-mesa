"use client";

import { useInventoryStore, type LojaInfo } from "@/lib/store/inventoryStore";

/**
 * Cadastro de lojas (código → nome) para telas que NÃO esperam a carga do inventário
 * (`rotas-inventario.ts`). Só lê `lojas`, que já vale antes da carga (localStorage +
 * semente) e se atualiza sozinho quando a carga termina. Não leia outro campo do store
 * por aqui: vendas/veículos/custos só valem depois do DataGate.
 */
export function useLojasCadastro(): Record<number, LojaInfo> {
  return useInventoryStore((s) => s.lojas);
}

export function nomeOuCodigo(lojas: Record<number, LojaInfo>, cod: number): string {
  const nome = lojas[cod]?.nome?.trim();
  return nome ? nome : `Loja ${cod}`;
}
