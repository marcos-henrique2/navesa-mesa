import type { Metadata } from "next";
import { VeiculosClient } from "@/components/VeiculosClient";
import { PageHeader } from "@/components/AppShell";

export const metadata: Metadata = { title: "Estoque de veículos" };

export default function VeiculosPage() {
  return (
    <>
      <PageHeader
        title="Estoque de veículos"
        subtitle="KPIs, filtros e tabela completa do estoque atual"
      />
      <div className="w-full px-4 py-6">
        <VeiculosClient />
      </div>
    </>
  );
}
