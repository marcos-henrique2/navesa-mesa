import type { ReactNode } from "react";
import { Minus, TrendingDown, TrendingUp } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Variação de um número da Visão geral (`deltaHtml` do protótipo): ícone + sinal + cor de token,
 * nunca só cor. Subiu = verde, caiu = vermelho (todos os números da tela são "subir é bom");
 * zero = cinza com traço.
 */
export function Variacao({ delta, className, children }: { delta: number; className?: string; children: ReactNode }) {
  const zero = Math.abs(delta) < 0.005;
  const Icone = zero ? Minus : delta > 0 ? TrendingUp : TrendingDown;
  return (
    <span
      className={cn(
        "inline-flex flex-wrap items-center gap-1 font-semibold tabular-nums",
        zero ? "text-[var(--text-muted)]" : delta > 0 ? "text-pos" : "text-neg",
        className,
      )}
    >
      <Icone className="size-3.5 shrink-0" aria-hidden="true" />
      {children}
    </span>
  );
}

/** "+1.234" / "−1.234" com o sinal de menos tipográfico. */
export function comSinal(v: number, formatar: (n: number) => string): string {
  if (Math.abs(v) < 0.005) return formatar(0);
  return `${v > 0 ? "+" : "−"}${formatar(Math.abs(v))}`;
}
