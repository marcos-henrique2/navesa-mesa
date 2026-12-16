import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type TomStatus = "ok" | "aviso" | "erro" | "info" | "neutro";

const TOM: Record<TomStatus, string> = {
  ok: "bg-posbg text-pos",
  aviso: "bg-warnbg text-warn",
  erro: "bg-negbg text-neg",
  info: "bg-accbg text-acc",
  neutro: "border border-line bg-surf2 text-[var(--text-muted)]",
};

/**
 * Selo de situação (`.badge` do protótipo): texto curto em caixa normal, 4 tons de token
 * + neutro. Use só para situação (Reservado, Em repasse, Parcial…), nunca como enfeite.
 * A cor nunca é a única pista: o texto diz a situação.
 */
export function StatusChip({ tom = "neutro", className, children }: { tom?: TomStatus; className?: string; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11.5px] font-bold leading-normal [&_svg]:size-[11px]",
        TOM[tom],
        className,
      )}
    >
      {children}
    </span>
  );
}
