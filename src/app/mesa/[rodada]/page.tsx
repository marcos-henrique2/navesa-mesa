import { RedirecionarRodada } from "@/components/mesa/RedirecionarRodada";
import { numeroDoSegmento } from "@/lib/mesa/tipos";

export default async function RodadaPage({ params }: { params: Promise<{ rodada: string }> }) {
  const { rodada } = await params;
  return (
    <div className="px-6 py-8">
      <RedirecionarRodada numero={numeroDoSegmento(rodada)} />
    </div>
  );
}
