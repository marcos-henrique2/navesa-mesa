"use client";

/** Peças compartilhadas das telas da Mesa de precificação. */

import Link from "next/link";
import type { ReactNode } from "react";
import { AlertCircle, ArrowLeft, CheckCircle2, Clock, Loader2, PlayCircle, XCircle, AlertTriangle, CircleDot } from "lucide-react";
import { cn } from "@/lib/utils";
import { rotuloRodada, type RodadaResumo, type StatusRodada } from "@/lib/mesa/tipos";

export const ROTULO_STATUS_RODADA: Record<StatusRodada, string> = {
  aguardando_planilha: "Aguardando planilha",
  decidida: "Decidida",
  publicando: "Publicando",
  publicada: "Publicada",
  conferida: "Conferida",
  cancelada: "Cancelada",
};

/** Passo da rodada que a linha/URL abre (mockup §3: "abre no passo certo"). */
export function passoDaRodada(r: Pick<RodadaResumo, "status" | "numero">): string {
  const base = `/mesa/${r.numero}`;
  switch (r.status) {
    case "aguardando_planilha":
      return `${base}/upload`;
    case "decidida":
    case "publicando":
      return `${base}/publicar`;
    default:
      return `${base}/conferencia`;
  }
}

export function StatusRodadaBadge({ r }: { r: RodadaResumo }) {
  const base = "inline-flex items-center gap-1.5 text-xs font-medium";
  switch (r.status) {
    case "aguardando_planilha":
      return <span className={cn(base, "text-[var(--text-muted)]")}><Clock className="h-3.5 w-3.5" /> Aguardando planilha</span>;
    case "decidida":
      return <span className={cn(base, "text-blue-700 dark:text-blue-400")}><CircleDot className="h-3.5 w-3.5" /> Decidida · {r.decididos} carros</span>;
    case "publicando":
      return <span className={cn(base, "text-blue-700 dark:text-blue-400")}><PlayCircle className="h-3.5 w-3.5" /> Publicando {r.publicados} de {r.decididos}</span>;
    case "publicada":
      return <span className={cn(base, "text-emerald-700 dark:text-emerald-400")}><CheckCircle2 className="h-3.5 w-3.5" /> Publicada · aguardando import do AA</span>;
    case "conferida":
      return r.divergencias_total > 0 ? (
        <span className={cn(base, "text-amber-700 dark:text-amber-400")}><AlertTriangle className="h-3.5 w-3.5" /> Conferida · {r.divergencias_total} diverg. explicada{r.divergencias_total === 1 ? "" : "s"}</span>
      ) : (
        <span className={cn(base, "text-emerald-700 dark:text-emerald-400")}><CheckCircle2 className="h-3.5 w-3.5" /> Conferida · 0 diverg.</span>
      );
    case "cancelada":
      return <span className={cn(base, "text-[var(--text-muted)]")}><XCircle className="h-3.5 w-3.5" /> Cancelada</span>;
  }
}

export function FaixaErro({ mensagem, onTentar }: { mensagem: string; onTentar?: () => void }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <span className="flex-1">{mensagem}</span>
      {onTentar && (
        <button type="button" onClick={onTentar} className="shrink-0 font-semibold underline">
          Tentar de novo
        </button>
      )}
    </div>
  );
}

export function Carregando({ texto }: { texto: string }) {
  return (
    <p className="flex items-center gap-2 text-sm text-[var(--text-muted)]">
      <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> {texto}
    </p>
  );
}

/** Linha "← Mesa   Rodada R014 · 09/12 · LOJA · 23 carros". */
export function CabecalhoPasso({ r, titulo, acao }: { r: RodadaResumo | null; titulo?: string; acao?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Link href="/mesa" className="inline-flex items-center gap-1 text-sm text-[var(--text-muted)] hover:text-[var(--text-strong)]">
        <ArrowLeft className="h-4 w-4" /> Mesa
      </Link>
      {r && (
        <p className="text-sm text-[var(--text-body)]">
          <span className="font-semibold text-[var(--text-strong)]">{titulo ? `${titulo} ` : "Rodada "}{rotuloRodada(r.numero)}</span>
          {" · "}
          {dataCurta(r.criado_em)} · {r.filtros?.loja ?? "TODAS"} · {r.total_itens} carros
          {r.status === "cancelada" && <span className="ml-2 font-semibold text-red-600">(cancelada)</span>}
        </p>
      )}
      {acao && <div className="ml-auto">{acao}</div>}
    </div>
  );
}

/** "09/12" (Brasília). */
export function dataCurta(iso: string): string {
  return new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "America/Sao_Paulo" });
}

/** "09/12 14:30" (Brasília). */
export function dataHoraCurta(iso: string): string {
  const d = new Date(iso);
  const hora = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
  return `${dataCurta(iso)} ${hora}`;
}

/** Valor da tela: "48.900" (sem R$ nem centavos — mockup §0). */
export function reaisTela(v: number | null | undefined): string {
  if (v == null) return "—";
  return Math.round(v).toLocaleString("pt-BR");
}

export const BOTAO_PRIMARIO =
  "inline-flex items-center gap-2 rounded-md bg-[var(--brand-700)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--brand-800)] disabled:cursor-not-allowed disabled:opacity-50";
export const BOTAO_SECUNDARIO =
  "inline-flex items-center gap-2 rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-3 py-1.5 text-sm font-medium text-[var(--text-body)] hover:bg-[var(--bg-muted)] disabled:cursor-not-allowed disabled:opacity-50";
