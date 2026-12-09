import { PageHeader } from "@/components/AppShell";
import { PublicarRodada } from "@/components/mesa/PublicarRodada";
import { notFound } from "next/navigation";
import { numeroDoSegmento } from "@/lib/mesa/tipos";

export default async function PublicarPage({ params }: { params: Promise<{ rodada: string }> }) {
  const { rodada } = await params;
  const numero = numeroDoSegmento(rodada);
  if (numero == null) notFound();
  return (
    <>
      <PageHeader title="Publicar no Auto Avaliar" subtitle="Copie placa, mínimo, compre por e anúncio, um carro por vez" />
      <div className="px-6 py-8">
        <PublicarRodada numero={numero} />
      </div>
    </>
  );
}
