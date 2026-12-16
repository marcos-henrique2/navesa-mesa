"use client";

/** Peças compartilhadas das telas de Relatórios salvos. */

import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

export function Dialogo({
  titulo,
  subtitulo,
  onFechar,
  children,
  rodape,
  largura = "max-w-2xl",
}: {
  titulo: string;
  subtitulo?: ReactNode;
  onFechar: () => void;
  children: ReactNode;
  rodape?: ReactNode;
  largura?: string;
}) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onFechar();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onFechar]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onFechar} role="dialog" aria-modal="true" aria-label={titulo}>
      <div
        className={cn("flex max-h-[90vh] w-full flex-col rounded-xl border border-[var(--border-soft)] bg-[var(--bg-surface)] shadow-xl", largura)}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border-soft)] px-5 py-4">
          <div>
            <h2 className="text-base font-bold text-[var(--text-strong)]">{titulo}</h2>
            {subtitulo && <div className="mt-0.5 text-xs text-[var(--text-muted)]">{subtitulo}</div>}
          </div>
          <button type="button" onClick={onFechar} aria-label="Fechar" className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-muted)]">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {rodape && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border-soft)] px-5 py-3">{rodape}</div>}
      </div>
    </div>
  );
}

export const BTN = "inline-flex items-center gap-1.5 rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-3 py-1.5 text-sm text-[var(--text-body)] hover:bg-[var(--bg-muted)] disabled:cursor-not-allowed disabled:opacity-50";
export const BTN_PRIM = "inline-flex items-center gap-1.5 rounded-md bg-[var(--brand-700)] px-3 py-1.5 text-sm font-medium text-white hover:bg-[var(--brand-800)] disabled:cursor-not-allowed disabled:opacity-50";
export const BTN_PERIGO = "inline-flex items-center gap-1.5 rounded-md bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50";
export const INPUT = "w-full rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-body)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-700)]";

export function Avatar({ iniciais, titulo, className }: { iniciais: string; titulo: string; className?: string }) {
  return (
    <span
      title={titulo}
      aria-label={titulo}
      className={cn("inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--brand-100)] text-[11px] font-bold text-[var(--brand-800)] dark:bg-[var(--brand-800)] dark:text-[var(--brand-100)]", className)}
    >
      {iniciais}
    </span>
  );
}

export function Selo({ children, tom = "neutro", titulo }: { children: ReactNode; tom?: "neutro" | "azul" | "verde" | "ambar" | "roxo" | "ciano"; titulo?: string }) {
  const cores = {
    neutro: "bg-[var(--bg-muted)] text-[var(--text-muted)]",
    azul: "bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300",
    verde: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300",
    ambar: "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300",
    roxo: "bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300",
    ciano: "bg-cyan-100 text-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300",
  } as const;
  return (
    <span title={titulo} className={cn("inline-flex items-center rounded px-1.5 py-px text-[11px] font-semibold uppercase tracking-wide", cores[tom])}>
      {children}
    </span>
  );
}
