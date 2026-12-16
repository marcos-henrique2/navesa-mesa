/**
 * Kit de gráficos SVG da repaginada — funções puras (escala, marcas do eixo, formatação e
 * interpolação). Tradução de `ticks()`, `axf()`, `curto()` e `tw()` do protótipo aprovado.
 * Sem DOM: testável em Node (tests/graficos-escala.test.ts).
 */

/** Marcas "redondas" do eixo (1, 2, 5 × 10ⁿ) cobrindo [min, max]. */
export function ticks(min: number, max: number, n = 4): number[] {
  const r = max - min || 1;
  const bruto = r / n;
  const p = Math.pow(10, Math.floor(Math.log10(bruto)));
  const m = bruto / p;
  const passo = (m < 1.5 ? 1 : m < 3 ? 2 : m < 7 ? 5 : 10) * p;
  const out: number[] = [];
  for (let v = Math.ceil(min / passo) * passo; v <= max + passo * 1e-9; v += passo) out.push(Number(v.toFixed(6)) || 0);
  return out;
}

/**
 * Domínio do eixo de valores: sempre inclui o zero (barras partem dele) e ganha uma folga
 * proporcional nas pontas que têm valor, para o rótulo não encostar na borda.
 */
export function dominioComZero(valores: readonly number[], folga = 0.08): [number, number] {
  let max = 0;
  let min = 0;
  for (const v of valores) {
    if (!Number.isFinite(v)) continue;
    if (v > max) max = v;
    if (v < min) min = v;
  }
  const pad = (max - min || 1) * folga;
  return [min < 0 ? min - pad : 0, max > 0 || min === 0 ? max + pad : 0];
}

/** Escala linear valor → pixel. Domínio degenerado vira o meio da faixa. */
export function escalaLinear(dominio: readonly [number, number], faixa: readonly [number, number]): (v: number) => number {
  const [d0, d1] = dominio;
  const [r0, r1] = faixa;
  const span = d1 - d0;
  if (span === 0) return () => (r0 + r1) / 2;
  return (v: number) => r0 + ((v - d0) / span) * (r1 - r0);
}

const NF0 = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });
const NF1 = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const NF2 = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Sinal de menos tipográfico. */
function sinal(v: number): string {
  return v < 0 ? "−" : "";
}

/** Rótulo do eixo em reais: "6,0 mi", "155 mil", "800", "0". */
export function formatarEixoBRL(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e6) return `${sinal(v)}${NF1.format(a / 1e6)} mi`;
  if (a >= 1e3) return `${sinal(v)}${NF0.format(a / 1e3)} mil`;
  return a === 0 ? "0" : `${sinal(v)}${NF0.format(a)}`;
}

/** Rótulo curto em cima da barra: "R$ 6,69 mi", "−R$ 155 mil", "R$ 812". O tooltip mostra o valor cheio. */
export function formatarCurtoBRL(v: number | null): string {
  if (v == null) return "—";
  const a = Math.abs(v);
  if (a >= 1e6) return `${sinal(v)}R$ ${NF2.format(a / 1e6)} mi`;
  if (a >= 1e4) return `${sinal(v)}R$ ${NF0.format(a / 1e3)} mil`;
  return `${sinal(Math.round(v))}R$ ${NF0.format(Math.round(a))}`;
}

/** Desacelera no fim (ease-out cúbica), como o `tw()` do protótipo. */
export function easeOutCubic(p: number): number {
  const t = Math.min(1, Math.max(0, p));
  return 1 - Math.pow(1 - t, 3);
}

/**
 * Valores no instante `p` (0–1, já com a curva aplicada) de uma transição `de` → `para`.
 * Itens novos (sem valor anterior) partem de `base` (o zero do gráfico); itens que saíram
 * não aparecem (o gráfico desenha só o que está em `para`).
 */
export function interpolarMapa(
  de: ReadonlyMap<string, number>,
  para: ReadonlyMap<string, number>,
  p: number,
  base = 0,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const [k, v] of para) {
    const a = de.get(k) ?? base;
    out.set(k, a + (v - a) * p);
  }
  return out;
}
