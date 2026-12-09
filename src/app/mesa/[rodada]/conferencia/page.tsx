import { PageHeader } from "@/components/AppShell";
import { ConferenciaRodada } from "@/components/mesa/ConferenciaRodada";
import { numeroDoSegmento } from "@/lib/mesa/tipos";

export default async function ConferenciaPage({ params }: { params: Promise<{ rodada: string }> }) {
  const { rodada } = await params;
  return (
    <>
      <PageHeader title="Conferência" subtitle="O que está no Auto Avaliar bate com o que a mesa decidiu?" />
      <div className="px-6 py-8">
        <ConferenciaRodada numero={numeroDoSegmento(rodada)} />
      </div>
    </>
  );
}
