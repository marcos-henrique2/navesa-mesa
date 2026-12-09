import { RedirecionarRodada } from "@/components/mesa/RedirecionarRodada";
import { notFound } from "next/navigation";
import { numeroDoSegmento } from "@/lib/mesa/tipos";

export default async function RodadaPage({ params }: { params: Promise<{ rodada: string }> }) {
  const { rodada } = await params;
  const numero = numeroDoSegmento(rodada);
  if (numero == null) notFound();
  return (
    <div className="px-6 py-8">
      <RedirecionarRodada numero={numero} />
    </div>
  );
}
