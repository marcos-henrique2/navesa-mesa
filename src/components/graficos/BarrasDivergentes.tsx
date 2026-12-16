"use client";

import { useMemo, type ReactNode } from "react";
import { dominioComZero, escalaLinear, formatarEixoBRL, ticks } from "@/lib/graficos/escala";
import { TooltipGrafico, useFocoGrafico } from "./useFocoGrafico";
import { useLargura } from "./useLargura";
import { useTransicaoValores } from "./useTransicaoValores";

export type BarraDivergente<K extends string> = { chave: K; valor: number; aria: string };

/**
 * Uma barra por item a partir do zero (verde acima, vermelho abaixo — cor só para o sinal),
 * na ordem recebida (`drawDist` do protótipo). Até ~60 barras; foco, tooltip e clique por barra.
 */
export function BarrasDivergentes<K extends string>({
  id,
  itens,
  ariaLabel,
  tooltip,
  onAtivar,
  altura,
  formatarEixo = formatarEixoBRL,
}: {
  id: string;
  itens: BarraDivergente<K>[];
  ariaLabel: string;
  tooltip: (k: K) => ReactNode;
  onAtivar?: (k: K) => void;
  altura?: number;
  formatarEixo?: (v: number) => string;
}) {
  const { ref, largura } = useLargura<HTMLDivElement>();
  const chaves = useMemo(() => itens.map((i) => i.chave), [itens]);
  const alvo = useMemo(() => new Map<string, number>(itens.map((i) => [i.chave, i.valor])), [itens]);
  const v = useTransicaoValores(id, alvo);
  const { foco, aberto, propsItem, caixaRef, tipRef } = useFocoGrafico({ chaves, onAtivar });

  const W = Math.max(300, largura);
  const mob = W < 560;
  const H = altura ?? (mob ? 220 : 250);
  const pl = mob ? 40 : 54;
  const pr = 8;
  const pt = 12;
  const pb = 18;
  const [mn, mx] = dominioComZero(itens.map((i) => i.valor), 0.06);
  const y = escalaLinear([mn, mx], [H - pb, pt]);
  const bw = (W - pl - pr) / Math.max(1, itens.length);
  const gap = bw > 6 ? Math.min(2, bw * 0.2) : Math.max(0.6, bw * 0.15);
  const marcas = ticks(mn, mx, 4);

  return (
    <div ref={(el) => { ref.current = el; caixaRef.current = el; }} className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="group" aria-label={ariaLabel} className="block overflow-visible [touch-action:pan-y]">
        {marcas.map((t) => (
          <g key={t}>
            <line x1={pl} x2={W - pr} y1={y(t)} y2={y(t)} stroke="var(--line)" />
            <text x={pl - 6} y={y(t) + 4} textAnchor="end" className="fill-[var(--text-muted)] text-[11px]">
              {formatarEixo(t)}
            </text>
          </g>
        ))}
        <line x1={pl} x2={W - pr} y1={y(0)} y2={y(0)} stroke="var(--line2)" strokeWidth={1.2} />
        {itens.map((it, i) => {
          const val = v.get(it.chave) ?? 0;
          const topo = y(Math.max(0, val));
          const alt = Math.max(1, Math.abs(y(val) - y(0)));
          return (
            <rect
              key={`mk-${it.chave}`}
              x={pl + i * bw + gap / 2}
              y={topo}
              width={Math.max(0.6, bw - gap)}
              height={alt}
              rx={bw > 8 ? 2 : 0}
              fill={it.valor < 0 ? "var(--neg)" : "var(--pos)"}
              opacity={foco != null && foco !== it.chave ? 0.35 : 1}
              className="transition-opacity duration-150 ease-out"
            />
          );
        })}
        {itens.map((it, i) => (
          <rect
            key={`hit-${it.chave}`}
            {...propsItem(it.chave, i)}
            x={pl + i * bw}
            y={pt}
            width={bw}
            height={H - pt - pb}
            fill="transparent"
            aria-label={it.aria}
            className="cursor-pointer outline-none focus-visible:stroke-[var(--acc)] focus-visible:[stroke-width:2]"
          />
        ))}
      </svg>
      <TooltipGrafico aberto={aberto} tipRef={tipRef}>
        {foco != null && tooltip(foco)}
      </TooltipGrafico>
    </div>
  );
}
