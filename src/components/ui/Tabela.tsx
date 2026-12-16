import type { HTMLAttributes, ReactNode, TdHTMLAttributes, ThHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

type Alinhar = "esquerda" | "direita" | "centro";
const ALINHAR: Record<Alinhar, string> = { esquerda: "text-left", direita: "text-right", centro: "text-center" };

/**
 * Tabela base da repaginada (`table`/`th`/`td` do protótipo): cabeçalho em fundo de superfície
 * 2, linhas de 44 px com divisória fina, números alinhados (tabular-nums) e rolagem horizontal
 * no contêiner. Linhas NUNCA animam (nem ao filtrar nem ao ordenar): só o hover muda a cor.
 *
 * `densa` = linhas de 42 px e 13 px (tabela do Estoque). `clicavel` = cursor e hover na linha.
 */
export function Tabela({
  densa = false,
  clicavel = false,
  rotulo,
  className,
  children,
  ...rest
}: {
  densa?: boolean;
  clicavel?: boolean;
  /** Legenda acessível (vira `<caption>` só para leitor de tela). */
  rotulo?: string;
  className?: string;
  children: ReactNode;
} & HTMLAttributes<HTMLTableElement>) {
  return (
    <div className="overflow-x-auto">
      <table
        className={cn(
          "w-full border-collapse tabular-nums",
          densa ? "text-apoio [&_td]:h-[42px]" : "text-corpo [&_td]:h-11",
          clicavel && "[&_tbody_tr]:cursor-pointer [&_tbody_tr:hover_td]:bg-hov",
          // Fim da tabela sem divisória dupla com a borda do Painel.
          "[&_tbody_tr:last-child_td]:border-b-0",
          className,
        )}
        {...rest}
      >
        {rotulo && <caption className="sr-only">{rotulo}</caption>}
        {children}
      </table>
    </div>
  );
}

export type Ordenacao = "ascending" | "descending";

/**
 * Cabeçalho de coluna. Com `onOrdenar`, o rótulo vira botão e `ordenacao` vira `aria-sort`.
 * Rótulo em caixa normal (sem CAIXA ALTA).
 */
export function Th({
  alinhar = "esquerda",
  ordenacao,
  onOrdenar,
  className,
  children,
  ...rest
}: {
  alinhar?: Alinhar;
  ordenacao?: Ordenacao | null;
  onOrdenar?: () => void;
  className?: string;
  children?: ReactNode;
} & ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      scope="col"
      aria-sort={onOrdenar ? (ordenacao ?? "none") : undefined}
      className={cn(
        "h-10 whitespace-nowrap border-b border-line bg-surf2 px-2.5 text-rotulo font-bold text-[var(--text-muted)] first:pl-4 last:pr-4",
        ALINHAR[alinhar],
        className,
      )}
      {...rest}
    >
      {onOrdenar ? (
        <button
          type="button"
          onClick={onOrdenar}
          className={cn(
            "inline-flex min-h-8 items-center gap-1 font-[inherit] hover:text-[var(--text-strong)] focus-visible:outline-2 focus-visible:outline-acc",
            ordenacao && "text-[var(--text-strong)]",
          )}
        >
          {children}
          <span aria-hidden="true" className={cn("text-[10px]", ordenacao ? "opacity-100" : "opacity-45")}>
            {ordenacao === "ascending" ? "▲" : ordenacao === "descending" ? "▼" : "↕"}
          </span>
        </button>
      ) : (
        children
      )}
    </th>
  );
}

export function Td({
  alinhar = "esquerda",
  className,
  children,
  ...rest
}: {
  alinhar?: Alinhar;
  className?: string;
  children?: ReactNode;
} & TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td
      className={cn("whitespace-nowrap border-b border-line px-2.5 first:pl-4 last:pr-4", ALINHAR[alinhar], className)}
      {...rest}
    >
      {children}
    </td>
  );
}
