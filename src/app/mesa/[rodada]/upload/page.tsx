import { PageHeader } from "@/components/AppShell";
import { UploadRodada } from "@/components/mesa/UploadRodada";
import { notFound } from "next/navigation";
import { numeroDoSegmento } from "@/lib/mesa/tipos";

export default async function UploadPage({ params }: { params: Promise<{ rodada: string }> }) {
  const { rodada } = await params;
  const numero = numeroDoSegmento(rodada);
  if (numero == null) notFound();
  return (
    <>
      <PageHeader title="Subir planilha preenchida" subtitle="Confira o que a mesa decidiu antes de gravar" />
      <div className="px-6 py-8">
        <UploadRodada numero={numero} />
      </div>
    </>
  );
}
