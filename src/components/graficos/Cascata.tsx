"use client";

import { useMemo, type ReactNode } from "react";
import { dominioComZero, escalaLinear, formatarCurtoBRL, formatarEixoBRL, ticks } from "@/lib/graficos/escala";
import { TooltipGrafico, useFocoGrafico } from "./useFocoGrafico";
import { useLargura } from "./useLargura";
import { useTransicaoValores } from "./useTransicaoValores";

export type TomBarra = "acc" | "cst" | "pos" | "neg";

export const COR_TOM: Record<TomBarra, string> = {
  acc: "var(--accfill)",
  cst: "var(--cst)",
  pos: "var(--pos)",
  neg: "var(--neg)",
};

export type DegrauCascata<K extends string> = {
  chave: K;
  /** Rótulo do eixo (até 2 linhas). */
  rotulo: [string] | [string, string];
  /** Rótulo curto em telas estreitas. */
  rotuloCurto: string;
  /** Faixa da barra [de, até]. */
  de: number;
  ate: number;
  /** Valor exibido acima/abaixo da barra (com sinal). */
  valor: number;
  tom: TomBarra;
  /** Desconto ganha "(−)" no rótulo e texto mais leve; total/resultado em negrito. */
  desconto: boolean;
  /** Texto do leitor de tela para o degrau. */
  aria: string;
};

/**
 * Cascata/ponte em SVG (`drawPonte` do protótipo): grade horizontal, linha do zero,
 * conectores tracejados entre degraus, valor curto em cada barra, foco por degrau com
 * tooltip e clique. As barras crescem na 1ª exibição e depois vão do valor antigo ao novo.
 */
export function Cascata<K extends string>({
  id,
  degraus,
  ariaLabel,
  tooltip,
  onAtivar,
}: {
  /** Identidade da animação (ex.: "vm-ponte"). */
  id: string;
  degraus: DegrauCascata<K>[];
  ariaLabel: string;
  tooltip: (k: K) => ReactNode;
  onAtivar?: (k: K) => void;
}) {
  const { ref, largura } = useLargura<HTMLDivElement>();
  const chaves = useMemo(() => degraus.map((d) => d.chave), [degraus]);
  const alvo = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of degraus) {
      m.set(`${d.chave}:de`, d.de);
      m.set(`${d.chave}:ate`, d.ate);
    }
    return m;
  }, [degraus]);
  // 1ª exibição: cada barra nasce com altura zero no ponto de partida dela.
  const inicio = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of degraus) {
      m.set(`${d.chave}:de`, d.de);
      m.set(`${d.chave}:ate`, d.de);
    }
    return m;
  }, [degraus]);
  const v = useTransicaoValores(id, alvo, inicio);
  const { foco, aberto, propsItem, caixaRef, tipRef } = useFocoGrafico({ chaves, onAtivar });

  const W = Math.max(300, largura);
  const mob = W < 560;
  const H = mob ? 240 : 270;
  const pl = mob ? 40 : 54;
  const pr = 6;
  const pt = 24;
  const pb = mob ? 34 : 38;
  const [mn, mx] = dominioComZero(degraus.flatMap((d) => [d.de, d.ate]));
  const y = escalaLinear([mn, mx], [H - pb, pt]);
  const bw = (W - pl - pr) / Math.max(1, degraus.length);
  const w = bw * 0.66;
  const bx = (i: number) => pl + i * bw + bw * 0.17;
  const marcas = ticks(mn, mx, 4);

  const geo = degraus.map((d, i) => {
    const a = v.get(`${d.chave}:de`) ?? d.de;
    const b = v.get(`${d.chave}:ate`) ?? d.de;
    const topo = y(Math.max(a, b));
    const alt = Math.max(1.5, Math.abs(y(a) - y(b)));
    const sobe = d.ate >= d.de && d.ate >= 0;
    const ly = sobe ? topo - 6 : Math.max(y(a), y(b)) + 14;
    return { d, i, x: bx(i), topo, alt, ly, fimNivel: y(b) };
  });

  return (
    <div ref={(el) => { ref.current = el; caixaRef.current = el; }} className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="group" aria-label={ariaLabel} className="block overflow-visible [touch-action:pan-y]">
        {marcas.map((t) => (
          <g key={t}>
            <line x1={pl} x2={W - pr} y1={y(t)} y2={y(t)} stroke="var(--line)" />
            <text x={pl - 6} y={y(t) + 4} textAnchor="end" className="fill-[var(--text-muted)] text-[11px]">
              {formatarEixoBRL(t)}
            </text>
          </g>
        ))}
        <line x1={pl} x2={W - pr} y1={y(0)} y2={y(0)} stroke="var(--line2)" strokeWidth={1.2} />
        {geo.slice(0, -1).map((g) => (
          <line key={`cn-${g.d.chave}`} x1={g.x + w} x2={bx(g.i + 1)} y1={g.fimNivel} y2={g.fimNivel} stroke="var(--line2)" strokeDasharray="3 3" />
        ))}
        {geo.map((g) => (
          <rect
            key={`mk-${g.d.chave}`}
            x={g.x}
            y={g.topo}
            width={w}
            height={g.alt}
            rx={3}
            fill={COR_TOM[g.d.tom]}
            opacity={foco != null && foco !== g.d.chave ? 0.35 : 1}
            className="transition-opacity duration-150 ease-out"
          />
        ))}
        {geo.map((g) => (
          <text key={`vl-${g.d.chave}`} x={g.x + w / 2} y={g.ly} textAnchor="middle" className="fill-[var(--text-strong)] text-[11.5px] font-bold">
            {mob ? formatarCurtoBRL(g.d.valor).replace("R$ ", "") : formatarCurtoBRL(g.d.valor)}
          </text>
        ))}
        {geo.map((g) => {
          const forte = !g.d.desconto;
          const cls = forte ? "fill-[var(--text-strong)] text-[11px] font-bold" : "fill-[var(--text-muted)] text-[11px]";
          const [l1, l2] = g.d.rotulo;
          return (
            <g key={`rt-${g.d.chave}`} aria-hidden="true">
              <text x={g.x + w / 2} y={H - (mob ? 18 : 20)} textAnchor="middle" className={cls}>
                {g.d.desconto ? "(−) " : ""}
                {mob ? g.d.rotuloCurto : l1}
              </text>
              {!mob && l2 && (
                <text x={g.x + w / 2} y={H - 6} textAnchor="middle" className={cls}>
                  {l2}
                </text>
              )}
            </g>
          );
        })}
        {geo.map((g) => (
          <rect
            key={`hit-${g.d.chave}`}
            {...propsItem(g.d.chave, g.i)}
            x={pl + g.i * bw}
            y={pt - 16}
            width={bw}
            height={H - pt - pb + 16}
            fill="transparent"
            aria-label={g.d.aria}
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
