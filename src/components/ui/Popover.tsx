"use client";

import { useCallback, useEffect, useId, useRef, useState, type FocusEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Popover simples ancorado num botão: clique abre/fecha; clique fora, ESC ou
 * foco saindo do componente (Tab) fecham. ESC e `fechar()` devolvem o foco ao
 * gatilho. Conteúdo é um painel `role="dialog"` não-modal. Mesmo padrão de
 * fechamento do `ExportDropdown`.
 */
export function Popover({
  trigger,
  children,
  triggerClassName,
  ariaLabel,
  align = "left",
  painelClassName,
}: {
  trigger: ReactNode;
  /** Conteúdo; recebe `fechar` pra ações que devem fechar o painel. */
  children: (fechar: () => void) => ReactNode;
  triggerClassName?: string;
  /** Rótulo do painel (leitor de tela). */
  ariaLabel: string;
  align?: "left" | "right";
  painelClassName?: string;
}) {
  const [aberto, setAberto] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const id = useId();
  const triggerId = `${id}-gatilho`;

  useEffect(() => {
    if (!aberto) return;
    const onClick = (ev: MouseEvent) => {
      if (rootRef.current?.contains(ev.target as Node)) return;
      setAberto(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      setAberto(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [aberto]);

  // Pelo id (não pelo ref): `fechar` é entregue ao render de `children`.
  const fechar = useCallback(() => {
    setAberto(false);
    document.getElementById(triggerId)?.focus();
  }, [triggerId]);

  // Foco saiu pra fora (Tab). relatedTarget null = clique em área não focável:
  // fica com o handler de mousedown (clique dentro do painel não fecha).
  const onBlur = (ev: FocusEvent<HTMLDivElement>) => {
    const destino = ev.relatedTarget as Node | null;
    if (destino && !rootRef.current?.contains(destino)) setAberto(false);
  };

  return (
    <div ref={rootRef} className="relative inline-block" onBlur={aberto ? onBlur : undefined}>
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        onClick={() => setAberto((a) => !a)}
        aria-expanded={aberto}
        aria-controls={id}
        aria-haspopup="dialog"
        className={triggerClassName}
      >
        {trigger}
      </button>
      {aberto && (
        <div
          id={id}
          role="dialog"
          aria-label={ariaLabel}
          className={cn(
            "absolute top-full z-30 mt-1 w-80 max-w-[calc(100vw-2rem)] rounded-lg border border-[var(--border-soft)] bg-[var(--bg-surface)] p-4 shadow-lg",
            align === "right" ? "right-0" : "left-0",
            painelClassName,
          )}
        >
          {children(fechar)}
        </div>
      )}
    </div>
  );
}
