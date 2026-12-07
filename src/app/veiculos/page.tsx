import { VeiculosClient } from "@/components/VeiculosClient";
import { PageHeader } from "@/components/AppShell";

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
