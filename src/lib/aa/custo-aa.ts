/**
 * CUSTO AA/NBS (PURO, centavos inteiros). Colunas do catálogo:
 *   Custo real sem valoriza (AA/NBS) · Valoriza (AA/NBS) · Custo total sem Forplan (AA/NBS) · Fonte do custo.
 *
 * Fonte única: a avaliação vigente CONFIÁVEL do Auto Avaliar (view `aa_avaliacao_vigente`,
 * status UTILIZADO > REPASSE > AGUARDANDO MESA) com "Valor avaliado" > 0. Com ela:
 *   custo real = "Valor avaliado";
 *   valoriza   = aquisição NBS − "Valor avaliado" (nunca negativa: avaliado acima da entrada → 0),
 *                de modo que custo real + valoriza = entrada. Sem aquisição: "Valor Top Dealer".
 *   (O "Valor Top Dealer" vem vazio em muitos carros, mas a diferença bate com o valoriza NBS.)
 * Sem ela: NBS (custo real = aquisição − valoriza NBS; valoriza = valoriza NBS, TIPO 11).
 *
 * Despesas do carro (sempre do NBS) = custo_total − (aquisição − valoriza NBS).
 * Custo total sem Forplan = custo real + despesas − Forplan.
 * Tudo em centavos inteiros para não desviar R$ 0,01 (regra do projeto).
 */

export type AvaliacaoAA = {
  aa_id: number;
  placa_norm: string;
  status: string;
  data_avaliacao: string | null;
  valor_avaliado: number | null;
  valor_top_dealer: number | null;
  /** status em UTILIZADO / REPASSE / AGUARDANDO MESA (regra da view). */
  confiavel: boolean;
};

export type FonteCusto = "AA" | "NBS";

export type EntradaCustoAA = {
  valor_aquisicao: number | null;
  valoriza: number | null;
  custo_total: number | null;
  custo_forplan: number | null;
  aa?: AvaliacaoAA | null;
};

export type CustoAA = {
  fonte: FonteCusto;
  custoReal: number | null;
  valoriza: number | null;
  custoTotalSemForplan: number | null;
};

/** Reais → centavos inteiros (null se ausente/não finito). */
export function emCentavos(v: number | null | undefined): number | null {
  if (v == null || !Number.isFinite(v)) return null;
  return Math.round(v * 100);
}

const reais = (c: number | null): number | null => (c == null ? null : c / 100);

/**
 * A avaliação AA só vale se confiável e com "Valor avaliado" > 0. Avaliado 0 (o AA grava 0
 * quando o campo veio vazio) daria custo real R$ 0; nesse caso o carro cai no NBS.
 */
export function avaliacaoUsavel(aa: AvaliacaoAA | null | undefined): aa is AvaliacaoAA {
  return !!aa && aa.confiavel && aa.valor_avaliado != null && Number.isFinite(aa.valor_avaliado) && aa.valor_avaliado > 0;
}

export function calcularCustoAA(e: EntradaCustoAA): CustoAA {
  const aquis = emCentavos(e.valor_aquisicao);
  const valNbs = emCentavos(e.valoriza) ?? 0;
  const total = emCentavos(e.custo_total);
  const forplan = emCentavos(e.custo_forplan) ?? 0;

  let fonte: FonteCusto;
  let custoReal: number | null;
  let valoriza: number | null;
  if (avaliacaoUsavel(e.aa)) {
    fonte = "AA";
    custoReal = emCentavos(e.aa.valor_avaliado);
    // Bônus = entrada − avaliado (só a coluna de valoriza; custo real e despesas não mudam).
    valoriza = aquis != null && custoReal != null ? Math.max(0, aquis - custoReal) : (emCentavos(e.aa.valor_top_dealer) ?? 0);
  } else {
    fonte = "NBS";
    custoReal = aquis != null ? aquis - valNbs : null;
    valoriza = aquis != null ? valNbs : emCentavos(e.valoriza);
  }

  const despesas = total != null && aquis != null ? total - (aquis - valNbs) : null;
  const semForplan = custoReal != null && despesas != null ? custoReal + despesas - forplan : null;

  return { fonte, custoReal: reais(custoReal), valoriza: reais(valoriza), custoTotalSemForplan: reais(semForplan) };
}

const PRIORIDADE: Record<string, number> = { UTILIZADO: 1, REPASSE: 2, "AGUARDANDO MESA": 3 };
export const STATUS_CONFIAVEIS: readonly string[] = ["UTILIZADO", "REPASSE", "AGUARDANDO MESA"];

/** Status como o banco grava (`aa_status_norm`): maiúsculo, sem acento, espaços colapsados. */
export function normalizarStatusAA(s: string | null | undefined): string | null {
  const t = (s ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
  return t === "" ? null : t;
}

/**
 * Espelho de `aa_avaliacao_vigente` (só para PRÉVIA do import; a grade lê a view):
 * por placa, UTILIZADO > REPASSE > AGUARDANDO MESA > outro; data mais recente; maior aa_id.
 */
export function escolherAvaliacao(lista: readonly AvaliacaoAA[]): AvaliacaoAA | null {
  let melhor: AvaliacaoAA | null = null;
  const chave = (a: AvaliacaoAA) => PRIORIDADE[a.status] ?? 9;
  for (const a of lista) {
    if (!melhor) { melhor = a; continue; }
    const pa = chave(a), pm = chave(melhor);
    if (pa !== pm) { if (pa < pm) melhor = a; continue; }
    const da = a.data_avaliacao ? Date.parse(a.data_avaliacao) : -Infinity;
    const dm = melhor.data_avaliacao ? Date.parse(melhor.data_avaliacao) : -Infinity;
    if (da !== dm) { if (da > dm) melhor = a; continue; }
    if (a.aa_id > melhor.aa_id) melhor = a;
  }
  return melhor;
}
