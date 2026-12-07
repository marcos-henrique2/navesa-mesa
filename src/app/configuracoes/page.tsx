import { PageHeader } from "@/components/AppShell";
import { ConfiguracoesIndex } from "@/components/ConfiguracoesIndex";

export default function ConfiguracoesPage() {
  return (
    <>
      <PageHeader title="Configurações" subtitle="Status do sync com o NBS, cadastros e telas de uso eventual" />
      <div className="mx-auto max-w-4xl px-6 py-8">
        <ConfiguracoesIndex />
      </div>
    </>
  );
}
