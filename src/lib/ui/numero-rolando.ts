/**
 * Número rolando (`roll()` do protótipo) e a regra de "1ª visita da sessão" — puro, testável.
 *
 * - Na 1ª visita da sessão a uma tela, o número conta de 0 até o valor.
 * - Depois, só rola do valor antigo para o novo quando o dado muda (troca de período).
 * - Voltar à tela na mesma sessão não reanima.
 */

/** Desacelera no fim (ease-out quártica), como o protótipo. */
export function easeOutQuart(p: number): number {
  const t = Math.min(1, Math.max(0, p));
  return 1 - Math.pow(1 - t, 4);
}

/** Valor mostrado `decorrido` ms depois do início de uma rolagem de `duracao` ms. */
export function valorNoInstante(de: number, para: number, decorrido: number, duracao: number): number {
  if (duracao <= 0 || decorrido >= duracao) return para;
  return de + (para - de) * easeOutQuart(decorrido / duracao);
}

/** Chave do sessionStorage com as telas já vistas (mesma ideia do protótipo, `nm-vistos`). */
export const CHAVE_VISTOS = "navesa-mesa:vistos";

export function lerVistos(bruto: string | null): Record<string, true> {
  if (!bruto) return {};
  try {
    const obj: unknown = JSON.parse(bruto);
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
    const out: Record<string, true> = {};
    for (const [k, v] of Object.entries(obj)) if (v) out[k] = true;
    return out;
  } catch {
    return {};
  }
}

export function ehPrimeiraVisita(bruto: string | null, tela: string): boolean {
  return !lerVistos(bruto)[tela];
}

/** Novo conteúdo do sessionStorage marcando `tela` como vista. */
export function marcarVista(bruto: string | null, tela: string): string {
  return JSON.stringify({ ...lerVistos(bruto), [tela]: true });
}

/**
 * De onde a rolagem parte. `null` = mostrar direto, sem animar (menos movimento, sem
 * mudança, 1º valor fora da 1ª visita).
 */
export function inicioDaRolagem(opts: {
  anterior: number | null;
  atual: number;
  primeiraVisita: boolean;
  reduzirMovimento: boolean;
}): number | null {
  if (opts.reduzirMovimento) return null;
  if (opts.anterior == null) return opts.primeiraVisita && opts.atual !== 0 ? 0 : null;
  return opts.anterior === opts.atual ? null : opts.anterior;
}
