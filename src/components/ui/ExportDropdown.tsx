"use client";

import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * EXPORT DROPDOWN — botão principal com seta que abre menu de opções.
 * Usado pra agrupar "Exportar XLSX" + "Exportar PDF" sob um único botão por relatório.
 *
 * Comportamento:
 * - Click no botão → toggle do menu
 * - Abriu → foco no 1º item habilitado; ↑/↓ (e Home/End) navegam entre os habilitados
 * - Click fora, foco saindo (Tab) ou ESC → fecha; ESC devolve o foco ao botão
 * - Cada item executa `onSelect`, fecha o menu e devolve o foco ao botão
 * - `disabled` propaga pro botão principal e desabilita o toggle
 */

export type ExportDropdownItem = {
  label: string;
  description?: string;
  icon?: ReactNode;
  onSelect: () => void | Promise<void>;
  disabled?: boolean;
  /** Linha separadora acima do item (agrupa itens de natureza diferente). */
  separadorAntes?: boolean;
  /** Selo curto à direita do rótulo (ex.: "novo"). */
  selo?: string;
};

export type ExportDropdownProps = {
  /** Conteúdo do botão principal (ícone + texto). */
  trigger: ReactNode;
  items: ExportDropdownItem[];
  /** Desabilita botão + menu. */
  disabled?: boolean;
  /** Classes Tailwind aplicadas no botão. */
  buttonClassName?: string;
  /** Texto de title= no botão (tooltip). */
  title?: string;
  /** Alinhamento horizontal do menu. */
  align?: "left" | "right";
  /** Esconde a seta (ex.: botão "⋯" só com ícone). */
  hideChevron?: boolean;
  /** aria-label do botão (obrigatório quando o trigger é só ícone). */
  ariaLabel?: string;
};

export function ExportDropdown({
  trigger,
  items,
  disabled = false,
  buttonClassName,
  title,
  align = "right",
  hideChevron = false,
  ariaLabel,
}: ExportDropdownProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const itensHabilitados = () =>
    Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? []);

  const fechar = (devolverFoco: boolean) => {
    setOpen(false);
    if (devolverFoco) triggerRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    itensHabilitados()[0]?.focus();
    const onClick = (ev: MouseEvent) => {
      if (!rootRef.current) return;
      if (rootRef.current.contains(ev.target as Node)) return;
      setOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const onMenuKeyDown = (ev: ReactKeyboardEvent<HTMLDivElement>) => {
    const lista = itensHabilitados();
    if (lista.length === 0) return;
    const atual = lista.indexOf(document.activeElement as HTMLButtonElement);
    let proximo: number | null = null;
    if (ev.key === "ArrowDown") proximo = atual < 0 ? 0 : (atual + 1) % lista.length;
    else if (ev.key === "ArrowUp") proximo = atual <= 0 ? lista.length - 1 : atual - 1;
    else if (ev.key === "Home") proximo = 0;
    else if (ev.key === "End") proximo = lista.length - 1;
    if (proximo === null) return;
    ev.preventDefault();
    lista[proximo].focus();
  };

  // Foco saiu pra fora (Tab). relatedTarget null = clique em área não focável:
  // fica com o handler de mousedown.
  const onBlur = (ev: FocusEvent<HTMLDivElement>) => {
    const destino = ev.relatedTarget as Node | null;
    if (destino && !rootRef.current?.contains(destino)) setOpen(false);
  };

  return (
    <div ref={rootRef} className="relative inline-block" onBlur={open ? onBlur : undefined}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => !disabled && setOpen((o) => !o)}
        disabled={disabled}
        title={title}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        className={cn(
          "inline-flex items-center gap-2 disabled:cursor-not-allowed disabled:opacity-50",
          buttonClassName,
        )}
      >
        {trigger}
        {!hideChevron && <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} aria-hidden="true" />}
      </button>

      {open && (
        <div
          ref={menuRef}
          role="menu"
          onKeyDown={onMenuKeyDown}
          className={cn(
            "absolute top-full mt-1 z-30 w-64 rounded-md border border-[var(--border-soft)] bg-[var(--bg-surface)] shadow-lg",
            align === "right" ? "right-0" : "left-0",
          )}
        >
          {items.map((item, idx) => (
            <button
              key={idx}
              type="button"
              role="menuitem"
              tabIndex={-1}
              disabled={item.disabled}
              onClick={async () => {
                if (item.disabled) return;
                fechar(true);
                await item.onSelect();
              }}
              className={cn(
                "flex w-full items-start gap-2 px-3 py-2 text-left text-sm hover:bg-[var(--bg-muted)] focus-visible:bg-[var(--bg-muted)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50",
                idx === 0 && "rounded-t-md",
                idx === items.length - 1 && "rounded-b-md",
                item.separadorAntes && "border-t border-[var(--border-soft)]",
              )}
            >
              {item.icon && <span className="mt-0.5 shrink-0">{item.icon}</span>}
              <span className="flex-1">
                <span className="flex items-center justify-between gap-2 font-medium text-[var(--text-strong)]">
                  {item.label}
                  {item.selo && (
                    <span className="rounded-full bg-[var(--brand-50)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--brand-700)] dark:bg-[var(--brand-900)]/40 dark:text-[var(--brand-300)]">
                      {item.selo}
                    </span>
                  )}
                </span>
                {item.description && (
                  <span className="mt-0.5 block text-xs text-[var(--text-muted)]">
                    {item.description}
                  </span>
                )}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
