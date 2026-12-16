import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Página não encontrada" };

export default function NaoEncontrado() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center px-6 py-12">
      <div className="w-full max-w-md rounded-lg border border-[var(--border-soft)] bg-[var(--bg-surface)] p-6 text-center shadow-[var(--shadow-sm)]">
        <p className="font-mono text-sm text-[var(--text-subtle)]">404</p>
        <h1 className="mt-1 text-lg font-bold text-[var(--text-strong)]">Página não encontrada</h1>
        <p className="mt-2 text-sm text-[var(--text-muted)]">O endereço pode ter mudado ou não existe mais.</p>
        <Link
          href="/"
          className="mt-5 inline-flex items-center rounded-md bg-[var(--brand-700)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--brand-800)]"
        >
          Voltar para o início
        </Link>
      </div>
    </div>
  );
}
