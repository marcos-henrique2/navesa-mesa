"use client";

import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import estilos from "./visao.module.css";

export type ColunaGrafico = {
  chave: string;
  /** Altura relativa (0–1) da barra. */
  proporcao: number;
  /** Número em cima da barra. */
  rotuloValor: string;
  /** Texto do eixo, embaixo. */
  rotuloEixo: string;
  /** Cor da barra (token). Padrão: --accfill. */
  cor?: string;
  /** Cor do número em cima (token). Padrão: texto forte. */
  corValor?: string;
  ariaLabel: string;
  /** Conteúdo da dica (tooltip) ao passar o mouse / focar. */
  dica: ReactNode;
  onClick?: () => void;
};

/**
 * Colunas simples da Visão geral (histograma de dias em estoque e vendas por mês), em HTML/CSS
 * como o protótipo (`.hist`/`.trend`): sem biblioteca de gráfico. Cada coluna é um botão (Tab +
 * Enter abre o mesmo que o clique); hover/foco escurece as outras e mostra a dica acima da coluna.
 *
 * `crescer`: barras crescem da base (1ª exibição da sessão). Depois disso, valor novo anima a
 * altura a partir do valor atual (transição de 300 ms), nunca do zero.
 */
export function GraficoColunas({
  colunas,
  altura = 120,
  crescer = false,
  rotulo,
}: {
  colunas: ColunaGrafico[];
  altura?: number;
  crescer?: boolean;
  /** Nome acessível do grupo. */
  rotulo: string;
}) {
  const [foco, setFoco] = useState<number | null>(null);
  const n = colunas.length;

  return (
    <div className="relative">
      <div
        role="group"
        aria-label={rotulo}
        className={cn(estilos.grafico, "grid items-end gap-2")}
        style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))`, height: altura }}
        onPointerLeave={() => setFoco(null)}
      >
        {colunas.map((c, i) => {
          const conteudo = (
            <>
              <span className="mb-1 block text-center text-[12.5px] font-bold" style={{ color: c.corValor }}>
                {c.rotuloValor}
              </span>
              <span className="flex flex-1 items-end">
                <span
                  data-barra=""
                  className={cn(
                    "block w-full rounded-t-[5px] rounded-b-[2px] transition-[height,opacity] duration-300 ease-out",
                    crescer && estilos.cresceY,
                  )}
                  style={{ height: `${Math.max(0, Math.min(1, c.proporcao)) * 100}%`, background: c.cor ?? "var(--accfill)", minHeight: c.proporcao > 0 ? 3 : 0 }}
                />
              </span>
              <span className="absolute inset-x-0 bottom-0.5 text-center text-rotulo text-[var(--text-muted)]">{c.rotuloEixo}</span>
            </>
          );
          const classe =
            "relative flex h-full flex-col justify-end rounded-lg border-0 bg-transparent p-0 pb-6 text-[var(--text-strong)] focus-visible:outline-2 focus-visible:outline-acc";
          const eventos = {
            onPointerEnter: () => setFoco(i),
            onFocus: () => setFoco(i),
            onBlur: () => setFoco(null),
          };
          return c.onClick ? (
            <button key={c.chave} type="button" data-item="" aria-label={c.ariaLabel} onClick={c.onClick} className={cn(classe, "cursor-pointer")} {...eventos}>
              {conteudo}
            </button>
          ) : (
            <div key={c.chave} data-item="" role="img" aria-label={c.ariaLabel} tabIndex={0} className={classe} {...eventos}>
              {conteudo}
            </div>
          );
        })}
      </div>
      {foco != null && colunas[foco] && (
        <DicaGrafico centroPct={((foco + 0.5) / n) * 100}>{colunas[foco].dica}</DicaGrafico>
      )}
    </div>
  );
}

/**
 * Caixa de dica dos gráficos (`.tip` do protótipo): fundo escuro nos dois temas, acima do item.
 * Posicionada pelo centro horizontal do item (em % da largura do gráfico), presa às bordas.
 */
export function DicaGrafico({ centroPct, children }: { centroPct: number; children: ReactNode }) {
  const lado = centroPct < 20 ? "esquerda" : centroPct > 80 ? "direita" : "centro";
  return (
    <div
      role="presentation"
      className={cn(
        "pointer-events-none absolute bottom-full z-20 mb-2 w-max min-w-[150px] max-w-[300px] rounded-[9px] border border-tipline bg-tipbg px-[11px] py-[9px] text-[12.5px] text-tiptx shadow-[var(--popsh)]",
        "[&_b]:mb-1 [&_b]:block [&_b]:text-[13px] [&_em]:mt-[5px] [&_em]:block [&_em]:text-rotulo [&_em]:not-italic [&_em]:text-tipacc",
        lado === "centro" && "-translate-x-1/2",
        lado === "direita" && "-translate-x-full",
      )}
      style={{ left: lado === "esquerda" ? `max(0px, ${centroPct}% - 75px)` : `${centroPct}%` }}
    >
      {children}
    </div>
  );
}

/** Linha "rótulo … valor" da dica. */
export function LinhaDica({ rotulo, valor }: { rotulo: string; valor: string }) {
  return (
    <span className="flex justify-between gap-4 text-tipsoft">
      <span>{rotulo}</span>
      <span className="font-semibold text-tiptx">{valor}</span>
    </span>
  );
}
