import { PageHeader } from "@/components/AppShell";
import { PublicarRodada } from "@/components/mesa/PublicarRodada";
import { numeroDoSegmento } from "@/lib/mesa/tipos";

export default async function PublicarPage({ params }: { params: Promise<{ rodada: string }> }) {
  const { rodada } = await params;
  return (
    <>
      <PageHeader title="Publicar no Auto Avaliar" subtitle="Copie placa, mínimo, compre por e anúncio, um carro por vez" />
      <div className="px-6 py-8">
        <PublicarRodada numero={numeroDoSegmento(rodada)} />
      </div>
    </>
  );
}
