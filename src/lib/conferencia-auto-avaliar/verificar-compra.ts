/**
 * CA49 — Verificação de "Compra" (portal) × custo. Só MEDE: nenhuma regra, alerta ou rótulo de
 * "custo" usa Compra nesta story. O resultado vai para a seção "Verificação de Compra" da story e
 * a adoção vira decisão do Marcos.
 *
 * Compara, por placa normalizada, o `Compra` do Anúncio mais recente com cada referência
 * (`valor_aquisicao`, `custo_total` de `veiculos_atual`; `repasses.valor_compra_repasse`).
 *
 * 100% PURO.
 */

import type { PlacaAA } from "@/lib/conferencia-auto-avaliar/anuncios";

export type DivergenciaCompra = {
  placa: string;
  compra: number;
  referencia: number;
  /** compra − referência, em centavos exatos (2 casas). */
  diferenca: number;
  /** diferença ÷ referência × 100. `null` com referência 0. */
  percentual: number | null;
};

export type RelatorioCompra = {
  referencia: string;
  /** Placas com Compra no anúncio mais recente. */
  placas_com_compra: number;
  /** Com Compra E valor de referência. */
  comparadas: number;
  /** Com Compra, sem valor de referência (placa fora da fonte, ou valor nulo). */
  sem_par: number;
  iguais_centavo: number;
  /** Diferentes, mas dentro de ±1% da referência. */
  dentro_1pct: number;
  fora_1pct: number;
  /** As 10 maiores divergências em valor absoluto. */
  maiores: DivergenciaCompra[];
};

const centavos = (n: number): number => Math.round(n * 100);

export function verificarCompra(
  placas: ReadonlyArray<PlacaAA>,
  referencia: string,
  valores: ReadonlyMap<string, number | null>,
): RelatorioCompra {
  let placas_com_compra = 0;
  let sem_par = 0;
  let iguais_centavo = 0;
  let dentro_1pct = 0;
  let fora_1pct = 0;
  const divergencias: DivergenciaCompra[] = [];
  for (const p of placas) {
    const compra = p.atual.compra;
    if (compra === null) continue;
    placas_com_compra++;
    const ref = valores.get(p.placa_norm);
    if (ref === undefined || ref === null) {
      sem_par++;
      continue;
    }
    const difC = centavos(compra) - centavos(ref);
    const percentual = ref === 0 ? null : (difC / 100 / ref) * 100;
    if (difC === 0) iguais_centavo++;
    else if (percentual !== null && Math.abs(percentual) <= 1) dentro_1pct++;
    else fora_1pct++;
    if (difC !== 0) divergencias.push({ placa: p.placa_norm, compra, referencia: ref, diferenca: difC / 100, percentual });
  }
  divergencias.sort((a, b) => Math.abs(b.diferenca) - Math.abs(a.diferenca) || a.placa.localeCompare(b.placa));
  return {
    referencia,
    placas_com_compra,
    comparadas: iguais_centavo + dentro_1pct + fora_1pct,
    sem_par,
    iguais_centavo,
    dentro_1pct,
    fora_1pct,
    maiores: divergencias.slice(0, 10),
  };
}
