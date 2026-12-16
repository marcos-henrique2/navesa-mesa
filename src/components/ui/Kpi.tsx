import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type TomKpi = "acc" | "pos" | "warn" | "neg" | "neutro";

const COR_TOM: Record<TomKpi, string> = {
  acc: "var(--acc)",
  pos: "var(--pos)",
  warn: "var(--warnbar)",
  neg: "var(--neg)",
  /** Traço cinza (Em trânsito, Custo total na Visão geral): número sem juízo de bom/ruim. */
  neutro: "var(--text-muted)",
};

/**
 * Card de número (`.kpi` / `.kx` do protótipo): rótulo, número grande, apoio e variação.
 *
 * - Rótulo em caixa normal (nunca CAIXA ALTA), sem ícone em círculo colorido, sem degradê.
 * - `tom` = traço de cor à esquerda (cards de total do Estoque: Total / Real / Preparação).
 * - Com `onClick` vira botão (`aria-pressed` = `ativo`), para cards que filtram a tela.
 * - O número entra como `valor` (ReactNode): texto pronto ou `<NumeroRolando>`. Card de total
 *   do Estoque NÃO usa número rolando na entrada.
 */
export function Kpi({
  rotulo,
  valor,
  apoio,
  variacao,
  tamanho = "md",
  tom,
  ativo,
  onClick,
  dica,
  semAnelProprio = false,
  controla,
  className,
}: {
  rotulo: ReactNode;
  valor: ReactNode;
  /** Linha cinza abaixo do número ("de 214 carros", "custo de fábrica"). */
  apoio?: ReactNode;
  /** Linha de variação: normalmente um `<KpiDelta>`. */
  variacao?: ReactNode;
  /** lg = número de painel (30 px) · md = 24 px · sm = 19 px (cards compactos). */
  tamanho?: "lg" | "md" | "sm";
  tom?: TomKpi;
  ativo?: boolean;
  onClick?: () => void;
  /** Explicação do número (title do card). */
  dica?: string;
  /** O destaque do ativo vem de fora (anel deslizante do Estoque): não pinta o contorno. */
  semAnelProprio?: boolean;
  /** id do conteúdo que o card filtra (aria-controls). */
  controla?: string;
  className?: string;
}) {
  const conteudo = (
    <>
      <span
        className={cn("flex items-center gap-1.5 text-rotulo font-semibold", tom ? "text-[var(--kpi-cor)]" : "text-[var(--text-muted)]")}
      >
        {rotulo}
      </span>
      <span
        className={cn(
          "mt-1.5 block font-bold tracking-[-0.025em] text-[var(--text-strong)] tabular-nums",
          tamanho === "lg" ? "text-numero" : tamanho === "md" ? "text-[1.5rem] leading-[1.15]" : "text-[1.1875rem] leading-[1.15]",
        )}
      >
        {valor}
      </span>
      {apoio != null && <span className="mt-1 block text-apoio text-[var(--text-muted)]">{apoio}</span>}
      {variacao != null && <span className="mt-1.5 block text-apoio">{variacao}</span>}
    </>
  );

  const classe = cn(
    "relative block rounded-superficie border border-line bg-[var(--bg-surface)] px-5 py-[18px] text-left max-md:p-3.5",
    tom && "border-l-4 border-l-[var(--kpi-cor)]",
    ativo && !semAnelProprio && "shadow-[inset_0_0_0_1.5px_var(--kpi-cor,var(--acc))]",
    className,
  );
  const estilo = tom ? ({ "--kpi-cor": COR_TOM[tom] } as CSSProperties) : undefined;

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-pressed={ativo ?? false}
        aria-controls={controla}
        title={dica}
        style={estilo}
        className={cn(
          classe,
          "w-full transition-[box-shadow,background-color] duration-150 ease-out hover:bg-surf2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acc",
          className,
        )}
      >
        {conteudo}
      </button>
    );
  }
  return (
    <div title={dica} style={estilo} className={classe}>
      {conteudo}
    </div>
  );
}
