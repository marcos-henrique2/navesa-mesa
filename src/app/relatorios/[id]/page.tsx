import { notFound } from "next/navigation";
import { GradeRelatorio } from "@/components/relatorios/GradeRelatorio";

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function RelatorioPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!RE_UUID.test(id)) notFound();
  return (
    <div className="px-6 py-6">
      <GradeRelatorio id={id.toLowerCase()} />
    </div>
  );
}
