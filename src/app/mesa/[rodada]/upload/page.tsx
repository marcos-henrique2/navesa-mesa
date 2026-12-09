import { PageHeader } from "@/components/AppShell";
import { UploadRodada } from "@/components/mesa/UploadRodada";
import { numeroDoSegmento } from "@/lib/mesa/tipos";

export default async function UploadPage({ params }: { params: Promise<{ rodada: string }> }) {
  const { rodada } = await params;
  return (
    <>
      <PageHeader title="Subir planilha preenchida" subtitle="Confira o que a mesa decidiu antes de gravar" />
      <div className="px-6 py-8">
        <UploadRodada numero={numeroDoSegmento(rodada)} />
      </div>
    </>
  );
}
