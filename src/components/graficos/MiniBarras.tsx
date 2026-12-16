"use client";

import { useId, useMemo, type ReactNode } from "react";
import { dominioComZero, escalaLinear, ticks } from "@/lib/graficos/escala";
import { TooltipGrafico, useFocoGrafico } from "./useFocoGrafico";
import { useLargura } from "./useLargura";
import { useTransicaoValores } from "./useTransicaoValores";

export type MiniBarra<K extends string> = {
  chave: K;
  rotulo: string;
  valor: number | null;
  /** Mês parcial: barra hachurada. */
  parcial?: boolean;
  aria: string;
};

/**
 * Minibarras (12 meses do painel do vendedor): eixo de valores com 2–3 marcas, rótulo
 * embaixo, negativo em vermelho, parcial hachurado. Foco + tooltip como no resto do kit.
 */
export function MiniBarras<K extends string>({
  id,
  itens,
  ariaLabel,
  tooltip,
  formatarEixo,
  cor = "var(--accfill)",
  altura = 150,
}: {
  id: string;
  itens: MiniBarra<K>[];
  ariaLabel: string;
  tooltip: (k: K) => ReactNode;
  formatarEixo: (v: number) => string;
  cor?: string;
  altura?: number;
}) {
  const padrao = useId().replace(/:/g, "");
  const { ref, largura } = useLargura<HTMLDivElement>(560);
  const chaves = useMemo(() => itens.map((i) => i.chave), [itens]);
  const alvo = useMemo(() => new Map<string, number>(itens.map((i) => [i.chave, i.valor ?? 0])), [itens]);
  const v = useTransicaoValores(id, alvo);
  const { foco, aberto, propsItem, caixaRef, tipRef } = useFocoGrafico({ chaves });

  const W = Math.max(260, largura);
  const H = altura;
  const pl = 44;
  const pr = 4;
  const pt = 8;
  const pb = 20;
  const [mn, mx] = dominioComZero(itens.map((i) => i.valor ?? 0), 0.06);
  const y = escalaLinear([mn, mx], [H - pb, pt]);
  const bw = (W - pl - pr) / Math.max(1, itens.length);
  const w = Math.min(34, bw * 0.62);
  const marcas = ticks(mn, mx, 2);

  return (
    <div ref={(el) => { ref.current = el; caixaRef.current = el; }} className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="group" aria-label={ariaLabel} className="block overflow-visible [touch-action:pan-y]">
        <defs>
          {(["pos", "neg"] as const).map((t) => (
            <pattern key={t} id={`${padrao}-${t}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" fill={t === "neg" ? "var(--neg)" : cor} opacity={0.3} />
              <rect width="3" height="6" fill={t === "neg" ? "var(--neg)" : cor} />
            </pattern>
          ))}
        </defs>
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
          const x = pl + i * bw + (bw - w) / 2;
          const negativo = (it.valor ?? 0) < 0;
          const fill = it.parcial ? `url(#${padrao}-${negativo ? "neg" : "pos"})` : negativo ? "var(--neg)" : cor;
          return (
            <g key={it.chave}>
              {it.valor != null && (
                <rect
                  x={x}
                  y={y(Math.max(0, val))}
                  width={w}
                  height={Math.max(it.valor === 0 ? 0 : 1, Math.abs(y(val) - y(0)))}
                  rx={2}
                  fill={fill}
                  opacity={foco != null && foco !== it.chave ? 0.35 : 1}
                  className="transition-opacity duration-150 ease-out"
                />
              )}
              <text x={x + w / 2} y={H - 4} textAnchor="middle" className="fill-[var(--text-muted)] text-[11px]" aria-hidden="true">
                {it.rotulo}
              </text>
            </g>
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
            className="cursor-default outline-none focus-visible:stroke-[var(--acc)] focus-visible:[stroke-width:2]"
          />
        ))}
      </svg>
      <TooltipGrafico aberto={aberto} tipRef={tipRef}>
        {foco != null && tooltip(foco)}
      </TooltipGrafico>
    </div>
  );
}
