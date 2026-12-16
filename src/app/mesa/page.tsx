import type { Metadata } from "next";
import { PageHeader } from "@/components/AppShell";
import { ListaRodadas } from "@/components/mesa/ListaRodadas";

export const metadata: Metadata = { title: "Mesa de precificação" };

export default function MesaPage() {
  return (
    <>
      <PageHeader
        title="Mesa de precificação"
        subtitle="Rodadas do Excel da mesa: gerar no Estoque, subir preenchido, publicar no Auto Avaliar e conferir"
      />
      <div className="px-6 py-8">
        <ListaRodadas />
      </div>
    </>
  );
}
