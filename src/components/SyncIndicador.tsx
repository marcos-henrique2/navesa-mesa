"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { lerRegistrosSync } from "@/lib/data/sync-log";
import { formatarDiaHora, indicadorSync, type IndicadorSync } from "@/lib/sync/status-sync";
import { cn } from "@/lib/utils";
import { Tooltip } from "./ui/Tooltip";

const INTERVALO_MIN_NAVEGACAO_MS = 2 * 60 * 1000;
const INTERVALO_POLLING_MS = 5 * 60 * 1000;
/** Re-renderiza o "há X min" sem reconsultar o banco. */
const INTERVALO_RELOGIO_MS = 60 * 1000;

/**
 * Hook: último sync do estoque (sync_log, fonte `veiculos`). Mesma cadência do
 * SyncAlertaBanner: reconsulta ao navegar (no máx. a cada 2 min), a cada 5 min
 * com a aba visível e ao voltar pra aba. Consulta falhou → "desconhecido".
 */
export function useIndicadorSync(): IndicadorSync {
  const pathname = usePathname();
  const [registros, setRegistros] = useState<Awaited<ReturnType<typeof lerRegistrosSync>> | null>(null);
  const [agora, setAgora] = useState(() => new Date());
  const ultimaConsulta = useRef(0);

  useEffect(() => {
    let vivo = true;
    const consultar = (forcar: boolean) => {
      if (document.visibilityState === "hidden") return;
      if (!forcar && Date.now() - ultimaConsulta.current < INTERVALO_MIN_NAVEGACAO_MS) return;
      lerRegistrosSync(["veiculos"])
        .then((r) => {
          if (!vivo) return;
          ultimaConsulta.current = Date.now();
          setRegistros(r);
          setAgora(new Date());
        })
        .catch(() => {
          if (vivo) setRegistros(null);
        });
    };
    consultar(false);
    const polling = setInterval(() => consultar(true), INTERVALO_POLLING_MS);
    const relogio = setInterval(() => setAgora(new Date()), INTERVALO_RELOGIO_MS);
    const aoMudarVisibilidade = () => consultar(false);
    document.addEventListener("visibilitychange", aoMudarVisibilidade);
    return () => {
      vivo = false;
      clearInterval(polling);
      clearInterval(relogio);
      document.removeEventListener("visibilitychange", aoMudarVisibilidade);
    };
  }, [pathname]);

  return registros ? indicadorSync(registros, agora) : { estado: "desconhecido" };
}

/** Ícone + texto (nunca só cor). `compacto` = sidebar recolhida: só ícone com tooltip. */
export function SyncIndicadorView({ indicador, compacto = false }: { indicador: IndicadorSync; compacto?: boolean }) {
  if (indicador.estado === "desconhecido") return null;
  const atrasado = indicador.estado === "atrasado";
  const Icone = atrasado ? AlertTriangle : CheckCircle2;
  const detalhe = `Último sync do estoque com o NBS: ${formatarDiaHora(indicador.ultimo)}`;
  const icone = (
    <Icone
      className={cn("h-3.5 w-3.5 shrink-0", atrasado ? "text-amber-600 dark:text-amber-400" : "text-emerald-600 dark:text-emerald-400")}
      aria-hidden="true"
    />
  );

  if (compacto) {
    return (
      <Tooltip content={`${indicador.texto}. ${detalhe}`} ariaLabel={indicador.texto} side="right">
        {icone}
      </Tooltip>
    );
  }

  return (
    <p
      className={cn(
        "flex items-center gap-1.5 text-[11px]",
        atrasado ? "font-medium text-amber-700 dark:text-amber-300" : "text-[var(--text-muted)]",
      )}
      title={detalhe}
    >
      {icone}
      <span>{indicador.texto}</span>
    </p>
  );
}
