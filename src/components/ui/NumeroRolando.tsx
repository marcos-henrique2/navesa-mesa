"use client";

import { useNumeroRolando } from "@/lib/hooks/useNumeroRolando";
import { cn } from "@/lib/utils";

/**
 * Número de painel que rola até o valor (ver `useNumeroRolando`). Para `Kpi.valor`.
 * NÃO usar nos cards de total do Estoque (decisão da repaginada: sem contagem na entrada).
 *
 * `formatar` deve ser estável ou barato; o texto renderizado já é o valor final.
 */
export function NumeroRolando({
  valor,
  formatar,
  contarDoZero = false,
  className,
}: {
  valor: number;
  formatar: (n: number) => string;
  /** Conta de 0 na montagem — passe `usePrimeiraVisita("tela")` da página. */
  contarDoZero?: boolean;
  className?: string;
}) {
  const ref = useNumeroRolando<HTMLSpanElement>({ valor, formatar, contarDoZero });
  return (
    <span ref={ref} className={cn("tabular-nums", className)}>
      {formatar(valor)}
    </span>
  );
}
