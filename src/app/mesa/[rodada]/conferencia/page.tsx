import { PageHeader } from "@/components/AppShell";
import { ConferenciaRodada } from "@/components/mesa/ConferenciaRodada";
import { notFound } from "next/navigation";
import { numeroDoSegmento } from "@/lib/mesa/tipos";

export default async function ConferenciaPage({ params }: { params: Promise<{ rodada: string }> }) {
  const { rodada } = await params;
  const numero = numeroDoSegmento(rodada);
  if (numero == null) notFound();
  return (
    <>
      <PageHeader title="Conferência" subtitle="O que está no Auto Avaliar bate com o que a mesa decidiu?" />
      <div className="px-6 py-8">
        <ConferenciaRodada numero={numero} />
      </div>
    </>
  );
}
