import type { VendaParsed } from "@/lib/parsers/tipos-nbs";

/**
 * Venda mais recente do chassi (carro vendido mais de uma vez). Venda sem data perde para
 * qualquer venda datada; entre iguais, fica a primeira. `undefined` se não houver venda.
 */
export function vendaMaisRecenteDoChassi(
  vendas: readonly VendaParsed[],
  chassi: string,
): VendaParsed | undefined {
  let melhor: VendaParsed | undefined;
  for (const v of vendas) {
    if (v.chassi !== chassi) continue;
    if (!melhor) {
      melhor = v;
      continue;
    }
    const t = v.data_venda?.getTime() ?? -Infinity;
    const tm = melhor.data_venda?.getTime() ?? -Infinity;
    if (t > tm) melhor = v;
  }
  return melhor;
}
