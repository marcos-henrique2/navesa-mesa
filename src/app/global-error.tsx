"use client";

import { useEffect } from "react";
import * as Sentry from "@sentry/nextjs";
import "./globals.css";

/**
 * Último recurso: substitui o layout raiz quando ele próprio quebra. Precisa
 * declarar <html>/<body> e não tem metadata (usa <title> do React).
 */
export default function ErroGlobal({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    // Sem o layout raiz não há script de tema: abre no escuro (o padrão).
    <html lang="pt-BR" className="dark">
      <body className="min-h-full bg-[var(--bg-app)] text-[var(--text-body)] antialiased">
        <title>Erro · Navesa Mesa</title>
        <div className="flex min-h-screen items-center justify-center px-6 py-12">
          <div className="w-full max-w-md rounded-lg border border-[var(--border-soft)] bg-[var(--bg-surface)] p-6 text-center shadow-[var(--shadow-sm)]">
            <h1 className="text-lg font-bold text-[var(--text-strong)]">O Navesa Mesa encontrou um erro</h1>
            <p className="mt-2 text-sm text-[var(--text-muted)]">
              O erro já foi registrado. Tente de novo; se continuar, avise o suporte.
            </p>
            {error.digest && <p className="mt-2 font-mono text-xs text-[var(--text-subtle)]">Código: {error.digest}</p>}
            <button
              type="button"
              onClick={() => unstable_retry()}
              className="mt-5 inline-flex items-center rounded-md bg-[var(--brand-700)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--brand-800)]"
            >
              Tentar de novo
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
