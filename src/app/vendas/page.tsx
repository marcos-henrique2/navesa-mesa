import { VendasAnalise } from "@/components/VendasAnalise";
import { PageHeader } from "@/components/AppShell";

export default function VendasPage() {
  return (
    <>
      <PageHeader
        title="Análise de vendas"
        subtitle="Composição de custos, ranking de vendedores, lojas e giro por marca"
      />
      <div className="w-full px-4 py-6">
        <VendasAnalise />
      </div>
    </>
  );
}
