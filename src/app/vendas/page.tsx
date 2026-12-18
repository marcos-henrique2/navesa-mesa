import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/AppShell";
import { MinhasVendas } from "@/components/MinhasVendas";
import { lerPapelDaSessao } from "@/lib/auth/papel";

export const metadata: Metadata = { title: "Minhas vendas" };

/**
 * A lista "Vendas (todas as lojas)" saiu (decisão do Marcos, 17/12/2026): as vendas de cada
 * loja ficam no painel de Vendas, uma aba por loja. `/vendas/[chassi]` (detalhe) continua.
 *
 * Exceção (docs/arquitetura/acesso-por-perfil.md §5.3): o VENDEDOR não abre o painel (todas as
 * lojas, ranking de vendedores, Play Plan) e aqui vê "Minhas vendas", as vendas em que ele é o
 * vendedor, de qualquer loja (o RLS da 059 recorta). Quem não é vendedor vai para o painel.
 */
export default async function VendasPage() {
  const papel = await lerPapelDaSessao();
  if (papel !== "vendedor") redirect("/vendas-usados-matriz");
  return (
    <>
      <PageHeader title="Minhas vendas" subtitle="As vendas em que você é o vendedor, de qualquer loja" />
      <div className="mx-auto max-w-7xl px-6 py-8 max-md:px-4">
        <MinhasVendas />
      </div>
    </>
  );
}
