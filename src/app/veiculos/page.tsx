import { VeiculosClient } from "@/components/VeiculosClient";

// Cabeçalho (título + Exportar ▾ + ⋯) é renderizado pela própria tabela, que
// tem o estado dos filtros/exports — ver VeiculosTable.
export default function VeiculosPage() {
  return <VeiculosClient />;
}
