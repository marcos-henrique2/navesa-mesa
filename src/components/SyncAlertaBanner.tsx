"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { AlertTriangle, ChevronDown, ChevronUp } from "lucide-react";
import { lerRegistrosSync } from "@/lib/data/sync-log";
import { FONTES_MONITORADAS, avaliarSync, formatarHaQuanto, mensagemAlertaSync, type AlertaSync } from "@/lib/sync/status-sync";
import { cn } from "@/lib/utils";

/** Reconsulta no máximo a cada 2 min ao navegar, e a cada 5 min com a aba aberta. */
const INTERVALO_MIN_NAVEGACAO_MS = 2 * 60 * 1000;
const INTERVALO_POLLING_MS = 5 * 60 * 1000;
const MINIMIZADO_KEY = "navesa-mesa:alerta-sync-minimizado";

/** Chave do alerta atual — minimizar vale só pra ESTE alerta (se mudar, reabre). */
function chaveAlerta(a: AlertaSync): string {
  if (a.nivel === "parado") return `parado:${a.desde?.toISOString() ?? "nunca"}`;
  return a.nivel;
}

function lerMinimizado(): string | null {
  try {
    return sessionStorage.getItem(MINIMIZADO_KEY);
  } catch {
    return null;
  }
}

/**
 * Banner global (todas as páginas do AppShell) quando o sync NBS → Supabase está
 * atrasado. Regra em `@/lib/sync/status-sync`. Consulta falhou → não mostra nada.
 * Não fecha de vez: só minimiza na sessão (sessionStorage).
 */
export function SyncAlertaBanner() {
  const pathname = usePathname();
  const [alerta, setAlerta] = useState<AlertaSync | null>(null);
  const [agora, setAgora] = useState(() => new Date());
  const [minimizadoChave, setMinimizadoChave] = useState<string | null>(null);
  const ultimaConsulta = useRef(0);

  useEffect(() => {
    let vivo = true;
    const consultar = (forcar: boolean) => {
      if (!forcar && Date.now() - ultimaConsulta.current < INTERVALO_MIN_NAVEGACAO_MS) return;
      lerRegistrosSync(FONTES_MONITORADAS)
        .then((registros) => {
          if (!vivo) return; // navegou no meio: a montagem seguinte reconsulta (marca só no sucesso aplicado)
          ultimaConsulta.current = Date.now();
          const t = new Date();
          setAlerta(avaliarSync(registros, t));
          setAgora(t);
          setMinimizadoChave(lerMinimizado());
        })
        .catch(() => {
          if (vivo) setAlerta(null);
        });
    };
    consultar(false);
    const intervalo = setInterval(() => consultar(true), INTERVALO_POLLING_MS);
    return () => {
      vivo = false;
      clearInterval(intervalo);
    };
  }, [pathname]);

  if (!alerta || alerta.nivel === "ok") return null;

  const chave = chaveAlerta(alerta);
  const minimizado = minimizadoChave === chave;
  const parado = alerta.nivel === "parado";
  const alternar = () => {
    const novo = minimizado ? null : chave;
    try {
      if (novo) sessionStorage.setItem(MINIMIZADO_KEY, novo);
      else sessionStorage.removeItem(MINIMIZADO_KEY);
    } catch {}
    setMinimizadoChave(novo);
  };

  const resumo = parado
    ? `Sincronização com o NBS parada${alerta.desde ? ` ${formatarHaQuanto(alerta.desde, agora)}` : ""}`
    : "Última atualização com o NBS falhou";

  return (
    <div
      role="alert"
      className={cn(
        "flex items-start gap-3 border-b px-4 md:px-6",
        minimizado ? "py-1.5" : "py-3",
        parado
          ? "border-red-700 bg-red-600 text-white dark:border-red-800 dark:bg-red-900 dark:text-red-50"
          : "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200",
      )}
    >
      <AlertTriangle className={cn("shrink-0", minimizado ? "mt-0.5 h-4 w-4" : "mt-0.5 h-5 w-5")} aria-hidden="true" />
      <p className={cn("flex-1", minimizado ? "text-xs font-semibold" : "text-sm font-medium")}>
        {minimizado ? resumo : mensagemAlertaSync(alerta, agora)}
      </p>
      <button
        type="button"
        onClick={alternar}
        className={cn(
          "inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition",
          parado ? "hover:bg-white/15" : "hover:bg-amber-100 dark:hover:bg-amber-900/40",
        )}
        aria-expanded={!minimizado}
      >
        {minimizado ? <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" /> : <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />}
        {minimizado ? "Detalhes" : "Minimizar"}
      </button>
    </div>
  );
}
