import type { VeiculoParsed } from "@/lib/parsers/nbs-xlsx";

/**
 * Custo total usado na plausibilidade FIPE do sync.
 *
 * Bug medido em 10/12/2026: toda linha de `fipe_batch` gravada pelo sync saía
 * com `plausibilidade_verificada = false` (nunca "confirmada"), enquanto as do
 * botão "Buscar FIPE" no browser saíam confirmadas. Causa: o bloco FIPE recebia
 * os `VeiculoParsed` do bloco VEÍCULOS, cujo `custo_total` vem da coluna
 * `CUSTO_TOTAL_FINAL` de NBS.VEICULOS — vazia pra carro em estoque. O custo
 * real (oficial, COD_CUSTO=105 do NBS.PKG_MARKUP_VEIC) só é gravado depois, no
 * banco, pelo bloco MARKUP OFICIAL. Sem custo, `validarPlausibilidadeFipe`
 * devolve `aplicado: false` e o item nunca conta como confirmado.
 *
 * Regra: o custo do banco SEMPRE vence quando é positivo. É o número oficial,
 * reconciliado ao centavo com o relatório do NBS, e é o mesmo que a tela e a
 * precificação usam — o guard tem que validar contra ele. `CUSTO_TOTAL_FINAL`
 * diverge do relatório oficial (287/287 veículos em 08/10/2026, ver
 * docs/sync-custos-markup-acesso.md), então nem quando vem preenchido é
 * preferível. Sem custo positivo no banco, mantém o do Oracle; sem nenhum dos
 * dois, o carro segue sem verificação (comportamento anterior).
 */
export type ResultadoCustoTotalFipe = {
  veiculos: VeiculoParsed[];
  /** Veículos cujo `custo_total` veio do banco. */
  doBanco: number;
  /** Veículos sem custo positivo em lugar nenhum — plausibilidade não será verificada. */
  semCusto: number;
};

function custoPositivo(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Mapa chassi → custo_total a partir das linhas do snapshot atual (`veiculos_atual`). */
export function mapaCustoTotalPorChassi(
  linhas: readonly { chassi: string | null; custo_total: number | string | null }[],
): Map<string, number> {
  const mapa = new Map<string, number>();
  for (const l of linhas) {
    const custo = custoPositivo(l.custo_total);
    if (l.chassi && custo != null) mapa.set(l.chassi, custo);
  }
  return mapa;
}

export function aplicarCustoTotalDoBanco(
  veiculos: readonly VeiculoParsed[],
  custoPorChassi: ReadonlyMap<string, number>,
): ResultadoCustoTotalFipe {
  let doBanco = 0;
  let semCusto = 0;
  const saida = veiculos.map((v) => {
    const custoBanco = custoPorChassi.get(v.chassi);
    if (custoBanco != null) {
      doBanco++;
      return custoBanco === v.custo_total ? v : { ...v, custo_total: custoBanco };
    }
    if (custoPositivo(v.custo_total) == null) semCusto++;
    return v;
  });
  return { veiculos: saida, doBanco, semCusto };
}
