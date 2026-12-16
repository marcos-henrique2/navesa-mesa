"use client";

/**
 * Célula preenchível da grade. Salva ao sair (blur) ou Enter (e desce); Esc desfaz; Tab segue.
 * Estados: salvando, erro (tentar de novo), conflito ([Manter o meu] / [Usar o dela]), aviso
 * (laranja, nunca bloqueia), mudou desde a sua última visita (azul).
 */

import { useState, type KeyboardEvent } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatarValor, lerEntrada, mesmoValor, type EstadoCelula, type ValorCelula } from "@/lib/relatorios/celula";
import type { FormatoPreenchivel } from "@/lib/relatorios/definicao";

export function CelulaEditavel({
  estado,
  formato,
  avisos,
  mudou,
  titulo,
  nomeDela,
  linha,
  colunaId,
  onSalvar,
  onManterOMeu,
  onUsarODela,
  catalogo = false,
}: {
  estado: EstadoCelula;
  formato: FormatoPreenchivel;
  avisos: readonly string[];
  mudou: boolean;
  /** Tooltip de autoria ("alterado por X às HH:MM · antes Y"). */
  titulo: string;
  nomeDela: string;
  linha: number;
  colunaId: string;
  onSalvar: (v: ValorCelula) => void;
  onManterOMeu: () => void;
  onUsarODela: () => void;
  /** Coluna do catálogo editável (FIPE): sem o fundo amarelo das preenchíveis. */
  catalogo?: boolean;
}) {
  const valorAtual: ValorCelula = estado.status !== "ocioso" && estado.meu !== undefined ? estado.meu : (estado.servidor?.valor ?? null);
  const [rascunho, setRascunho] = useState<string | null>(null);
  const [erroEntrada, setErroEntrada] = useState<string | null>(null);
  const editando = rascunho != null;

  function confirmar(): boolean {
    if (rascunho == null) return true;
    const r = lerEntrada(rascunho, formato);
    if (!r.ok) {
      setErroEntrada(r.erro);
      return false;
    }
    setErroEntrada(null);
    setRascunho(null);
    if (!mesmoValor(r.valor, estado.servidor?.valor ?? null) || estado.status === "erro") onSalvar(r.valor);
    return true;
  }

  function focarAbaixo() {
    const prox = document.querySelector<HTMLInputElement>(`[data-cel="${linha + 1}:${colunaId}"]`);
    prox?.focus();
  }

  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      if (confirmar()) focarAbaixo();
    } else if (e.key === "Escape") {
      setRascunho(null);
      setErroEntrada(null);
      e.currentTarget.blur();
    }
  }

  const numerico = formato !== "texto";
  const temAviso = avisos.length > 0;
  const tituloFinal = [erroEntrada, estado.erro, ...avisos, titulo].filter(Boolean).join("\n");

  if (estado.status === "conflito") {
    return (
      <div className="min-w-[9rem] rounded border border-red-400 bg-red-50 p-1 text-[11px] dark:bg-red-950/40">
        <div className="text-red-800 dark:text-red-200">
          {nomeDela} mudou para <b>{formatarValor(estado.dela?.valor ?? null, formato) || "vazio"}</b>; o seu: <b>{formatarValor(estado.meu ?? null, formato) || "vazio"}</b>
        </div>
        <div className="mt-1 flex gap-1">
          <button type="button" onClick={onManterOMeu} className="rounded bg-red-600 px-1.5 py-0.5 font-semibold text-white">
            Manter o meu
          </button>
          <button type="button" onClick={onUsarODela} className="rounded border border-red-400 px-1.5 py-0.5 text-red-800 dark:text-red-200">
            Usar o dela
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative" title={tituloFinal}>
      <input
        data-cel={`${linha}:${colunaId}`}
        aria-label={titulo}
        inputMode={numerico ? "decimal" : "text"}
        value={editando ? rascunho : formatarValor(valorAtual, formato)}
        onFocus={(e) => {
          // Rascunho inválido continua lá (com o erro) até a pessoa corrigir ou apertar Esc.
          if (rascunho == null) setRascunho(formatarValor(valorAtual, formato));
          e.currentTarget.select();
        }}
        onChange={(e) => {
          setRascunho(e.target.value);
          if (erroEntrada) setErroEntrada(null);
        }}
        onBlur={() => {
          // Inválido: NÃO descarta em silêncio — fica o texto digitado, vermelho, com o motivo.
          confirmar();
        }}
        onKeyDown={onKey}
        className={cn(
          "w-full min-w-[6.5rem] rounded border px-1.5 py-1 text-sm outline-none focus:ring-2 focus:ring-[var(--brand-700)]",
          numerico && "text-right tabular-nums",
          catalogo
            ? "border-transparent bg-transparent hover:border-[var(--border-soft)] focus:bg-[var(--bg-surface)]"
            : "border-amber-200 bg-amber-50 dark:border-amber-900/60 dark:bg-amber-950/30",
          mudou && "border-blue-400 bg-blue-50 dark:bg-blue-950/40",
          temAviso && "border-orange-400 bg-orange-100 dark:bg-orange-950/50",
          (estado.status === "erro" || erroEntrada) && "border-red-500 bg-red-50 dark:bg-red-950/40",
        )}
      />
      {estado.status === "salvando" && <Loader2 className="absolute right-1 top-1/2 h-3 w-3 -translate-y-1/2 animate-spin motion-reduce:animate-none text-[var(--text-muted)]" />}
      {estado.status === "erro" && (
        <button
          type="button"
          onClick={() => onSalvar(estado.meu ?? null)}
          className="absolute right-0.5 top-1/2 -translate-y-1/2 rounded bg-red-600 px-1 text-[11px] font-semibold text-white"
          title={estado.erro}
        >
          tentar
        </button>
      )}
      {temAviso && estado.status === "ocioso" && <AlertTriangle className="absolute right-1 top-1/2 h-3 w-3 -translate-y-1/2 text-orange-600" />}
      {erroEntrada && <div className="absolute left-0 top-full z-10 mt-0.5 whitespace-nowrap rounded bg-red-600 px-1.5 py-0.5 text-[11px] text-white">{erroEntrada}</div>}
    </div>
  );
}
