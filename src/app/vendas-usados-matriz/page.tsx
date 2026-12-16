import type { Metadata } from "next";
import { Suspense } from "react";
import { PainelVendasMatriz } from "@/components/vendas-matriz/PainelVendasMatriz";

export const metadata: Metadata = { title: "Painel Matriz" };

/**
 * `/vendas-usados-matriz` — painel executivo (Fase 1 + Fase 2). O estado (mês, aba e filtros
 * da aba Vendas) mora na URL via `useSearchParams`, que exige um limite de Suspense —
 * mesmo padrão de `/precificar` e `/login`.
 */
export default function VendasUsadosMatrizPage() {
  return (
    <Suspense fallback={null}>
      <PainelVendasMatriz />
    </Suspense>
  );
}
