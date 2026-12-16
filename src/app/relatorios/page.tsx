import type { Metadata } from "next";
import { PageHeader } from "@/components/AppShell";
import { ListaRelatorios } from "@/components/relatorios/ListaRelatorios";

export const metadata: Metadata = { title: "Relatórios" };

export default function RelatoriosPage() {
  return (
    <>
      <PageHeader
        title="Relatórios"
        subtitle="Planilhas vivas: os dados do estoque atualizam sozinhos, as colunas amarelas vocês preenchem."
      />
      <div className="px-6 py-8">
        <ListaRelatorios />
      </div>
    </>
  );
}
