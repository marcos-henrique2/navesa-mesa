import { redirect } from "next/navigation";

/**
 * A lista "Vendas (todas as lojas)" saiu (decisão do Marcos, 17/12/2026): as vendas de cada
 * loja ficam no painel de Vendas, uma aba por loja. `/vendas/[chassi]` (detalhe) continua.
 */
export default function VendasPage() {
  redirect("/vendas-usados-matriz");
}
