import type { Metadata } from "next";
import { Suspense } from "react";
import { PainelVendasMatriz } from "@/components/vendas-matriz/PainelVendasMatriz";

export const metadata: Metadata = { title: "Vendas" };

/**
 * `/vendas-usados-matriz` — painel executivo de vendas, uma loja por vez (abas no topo,
 * `?loja=`; sem ela, a Matriz). O estado (loja, mês, aba e filtros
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
