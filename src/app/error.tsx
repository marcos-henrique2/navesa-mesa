"use client";

import { useEffect } from "react";
import * as Sentry from "@sentry/nextjs";

/**
 * Error boundary das rotas (abaixo do layout raiz): mantém o menu e mostra
 * uma mensagem amigável no lugar da página que quebrou. O erro vai pro Sentry.
 */
export default function ErroDaPagina({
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
    <div className="flex min-h-[60vh] items-center justify-center px-6 py-12">
      <div className="w-full max-w-md rounded-lg border border-[var(--border-soft)] bg-[var(--bg-surface)] p-6 text-center shadow-[var(--shadow-sm)]">
        <h1 className="text-lg font-bold text-[var(--text-strong)]">Algo deu errado nesta tela</h1>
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
  );
}
