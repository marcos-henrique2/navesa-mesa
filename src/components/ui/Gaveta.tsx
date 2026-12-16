"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, X } from "lucide-react";
import { cn } from "@/lib/utils";

const FOCAVEIS =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/**
 * Gaveta lateral (`gavOpen/gavDraw` do protótipo): desliza da direita em 300 ms (curva
 * `--drawer`), fundo escurecido, foco preso dentro, ESC e clique no fundo fecham, o foco
 * volta para quem abriu. Pilha: com `onVoltar`, mostra "Voltar" e o conteúdo novo entra com
 * um deslize curto (180 ms). Menos movimento: abre e troca sem deslizar.
 *
 * Fica montada o tempo todo (fechada = fora da tela e invisível), então o fechamento também
 * anima; quem usa mantém o último conteúdo enquanto `aberta` é `false`.
 */
export function Gaveta({
  aberta,
  onFechar,
  titulo,
  contexto,
  onVoltar,
  rotuloVoltar,
  chaveConteudo,
  children,
}: {
  aberta: boolean;
  onFechar: () => void;
  titulo: ReactNode;
  /** Linha pequena acima do título ("Conta do carro · venda em 12/12"). */
  contexto?: ReactNode;
  /** Presente quando há tela anterior na pilha. */
  onVoltar?: () => void;
  /** "Voltar para Bruna Martins". */
  rotuloVoltar?: string;
  /** Muda a cada troca de tela da pilha (anima a entrada do conteúdo). */
  chaveConteudo: string;
  children: ReactNode;
}) {
  const idTitulo = useId();
  const painelRef = useRef<HTMLElement | null>(null);
  const fecharRef = useRef<HTMLButtonElement | null>(null);
  const voltarRef = useRef<HTMLButtonElement | null>(null);
  const corpoRef = useRef<HTMLDivElement | null>(null);
  const onFecharRef = useRef(onFechar);

  useEffect(() => {
    onFecharRef.current = onFechar;
  });

  useEffect(() => {
    if (!aberta) return;
    const quemAbriu = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const t = window.setTimeout(() => fecharRef.current?.focus({ preventScroll: true }), 40);
    const onKey = (e: KeyboardEvent) => {
      const painel = painelRef.current;
      if (e.key === "Escape") {
        e.preventDefault();
        onFecharRef.current();
        return;
      }
      if (e.key !== "Tab" || !painel) return;
      const els = [...painel.querySelectorAll<HTMLElement>(FOCAVEIS)].filter((x) => x.getClientRects().length > 0);
      if (els.length === 0) return;
      const primeiro = els[0];
      const ultimo = els[els.length - 1];
      // Foco fora da gaveta (ex.: o item clicado saiu da tela ao trocar a pilha): volta para dentro.
      if (!painel.contains(document.activeElement)) {
        e.preventDefault();
        (e.shiftKey ? ultimo : primeiro).focus();
      } else if (e.shiftKey && document.activeElement === primeiro) {
        e.preventDefault();
        ultimo.focus();
      } else if (!e.shiftKey && document.activeElement === ultimo) {
        e.preventDefault();
        primeiro.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      if (quemAbriu?.isConnected) quemAbriu.focus({ preventScroll: true });
    };
  }, [aberta]);

  // Troca de tela na pilha: volta ao topo do conteúdo. O botão clicado (item da lista, "Voltar"
  // que some no 1º nível) sai do DOM e o foco cairia no body: põe no cabeçalho da gaveta.
  useEffect(() => {
    corpoRef.current?.scrollTo({ top: 0 });
    const painel = painelRef.current;
    if (aberta && painel && !painel.contains(document.activeElement)) {
      (voltarRef.current ?? fecharRef.current)?.focus({ preventScroll: true });
    }
  }, [chaveConteudo, aberta]);

  if (typeof document === "undefined") return null;
  return createPortal(
    <>
      <div
        aria-hidden="true"
        onClick={onFechar}
        className={cn(
          "fixed inset-0 z-[58] bg-[rgba(5,8,14,0.5)] transition-[opacity,visibility] duration-300 ease-drawer motion-reduce:transition-none",
          aberta ? "visible opacity-100" : "invisible opacity-0",
        )}
      />
      <aside
        ref={painelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={idTitulo}
        aria-hidden={!aberta}
        inert={!aberta}
        className={cn(
          "fixed inset-y-0 right-0 z-[60] flex w-[min(640px,100vw)] flex-col border-l border-line2 bg-[var(--bg-app)] shadow-[var(--popsh)] transition-[transform,visibility] duration-300 ease-drawer motion-reduce:transition-none",
          aberta ? "visible translate-x-0" : "invisible translate-x-full",
        )}
      >
        <header className="flex items-start gap-2.5 border-b border-line bg-[var(--bg-surface)] py-4 pl-5 pr-4">
          {onVoltar && (
            <button
              ref={voltarRef}
              type="button"
              onClick={onVoltar}
              aria-label={rotuloVoltar ?? "Voltar"}
              className="-ml-2 inline-flex size-9 shrink-0 items-center justify-center rounded-controle text-[var(--text-muted)] hover:bg-surf2 hover:text-[var(--text-strong)] focus-visible:outline-2 focus-visible:outline-acc"
            >
              <ChevronLeft className="size-5" aria-hidden="true" />
            </button>
          )}
          <div className="min-w-0 flex-1">
            {contexto != null && <p className="mb-1 text-apoio text-[var(--text-muted)]">{contexto}</p>}
            <h2 id={idTitulo} className="flex flex-wrap items-center gap-2 text-[18px] font-bold leading-tight text-[var(--text-strong)]">
              {titulo}
            </h2>
          </div>
          <button
            ref={fecharRef}
            type="button"
            onClick={onFechar}
            aria-label="Fechar painel"
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-controle text-[var(--text-muted)] hover:bg-surf2 hover:text-[var(--text-strong)] focus-visible:outline-2 focus-visible:outline-acc"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </header>
        <div ref={corpoRef} className="flex-1 overflow-y-auto overscroll-contain px-5 pb-10 pt-4">
          <div
            key={chaveConteudo}
            className="grid content-start gap-3.5 transition-[opacity,transform] duration-[180ms] ease-out starting:translate-x-2.5 starting:opacity-0 motion-reduce:transition-none"
          >
            {children}
          </div>
        </div>
      </aside>
    </>,
    document.body,
  );
}
