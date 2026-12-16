import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Superfície da repaginada (`.surf` + `.blk` do protótipo): fundo de superfície, borda fina e
 * raio de superfície. Sem sombra colorida, sem degradê. Com `titulo`, ganha o cabeçalho de
 * seção (título 16 px, apoio cinza e ações à direita).
 */
export function Painel({
  titulo,
  apoio,
  acoes,
  semPadding = false,
  as: Tag = "section",
  className,
  children,
  ...rest
}: {
  titulo?: ReactNode;
  /** Texto de apoio ao lado/abaixo do título (período, fonte do dado). */
  apoio?: ReactNode;
  /** Botões/links do canto direito do cabeçalho. */
  acoes?: ReactNode;
  /** Sem o respiro interno (tabela que encosta na borda). O cabeçalho mantém o seu. */
  semPadding?: boolean;
  as?: "section" | "div" | "article";
  className?: string;
  children?: ReactNode;
} & Omit<HTMLAttributes<HTMLElement>, "title">) {
  const temCabecalho = titulo != null || acoes != null;
  return (
    <Tag
      className={cn("rounded-superficie border border-line bg-[var(--bg-surface)]", !semPadding && "p-5", className)}
      {...rest}
    >
      {temCabecalho && (
        <SecaoCabecalho titulo={titulo} apoio={apoio} acoes={acoes} className={semPadding ? "px-5 pt-4" : undefined} />
      )}
      {children}
    </Tag>
  );
}

/** Cabeçalho de seção (`.bh`): usado pelo Painel e solto, acima de uma tabela, por exemplo. */
export function SecaoCabecalho({
  titulo,
  apoio,
  acoes,
  className,
}: {
  titulo?: ReactNode;
  apoio?: ReactNode;
  acoes?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("mb-3.5 flex flex-wrap items-center justify-between gap-2.5", className)}>
      <div className="min-w-0">
        {titulo != null && <h2 className="text-secao font-bold text-[var(--text-strong)]">{titulo}</h2>}
        {apoio != null && <p className="mt-0.5 text-apoio text-[var(--text-muted)]">{apoio}</p>}
      </div>
      {acoes != null && <div className="flex flex-wrap items-center gap-2">{acoes}</div>}
    </div>
  );
}
