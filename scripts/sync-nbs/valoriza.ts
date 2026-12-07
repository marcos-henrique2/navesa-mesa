import type { Connection } from "oracledb";

/**
 * "Valoriza" / "Ganhos Indiretos" — créditos que abatem o custo de aquisição
 * efetivo do carro (bônus de fábrica, ajustes, Venda+Ganhe, reembolsos etc.).
 *
 * FONTE DA VERDADE (decisão Marcos, 07/12/2026): a coluna "Ganhos Indiretos"
 * do relatório manual NBS "Custos de Veículos em Estoque". Essa coluna é a
 * soma de VALOR_FINAL em NBS.VEICULOS_CUSTOS_ESPECIFICOS de TODOS os
 * CODIGO_CUSTO classificados com NBS.CUSTOS_ESPECIFICOS.TIPO = 11 (32 códigos
 * hoje: 620 Ford Valoriza, 462 Bonus CVP, 510 Ajuste Novos, 249 Ajuste de
 * Novos, 600 Venda+Ganhe, 602 Bonus Atacado, 608 Bonus Emplacamento, 619
 * Ajuste Usados, 665 Reembolso de Multas, ...). A classificação é resolvida
 * por subquery no Oracle — código novo cadastrado com TIPO=11 entra sozinho.
 * Mesma técnica de TIPO=7/TIPO=9 em custos-estoque-detalhado.ts (CE.TIPO, não
 * VCE.TIPO).
 *
 * Validado 07/12/2026 contra o PDF "Custos de Veículos em Estoque" (297
 * carros, Navesa): TIPO=11 somado por CHASSI_RESUMIDO|LOJA_ATUAL bateu
 * 297/297 ao centavo. A regra antiga (só CODIGO_CUSTO 620+462) batia 294/297
 * (ex.: SDL6D60 PDF 37.266,76 vs 30.000; SCW3A48 1.500 vs 0; EOB3A65 3.500
 * vs 0) — no estoque inteiro (~1.128 carros) 31 perdiam parte/todo o ganho.
 *
 * Histórico: o comentário anterior dizia que o campo "Ganhos Indiretos" do
 * NBS tinha 27% de erro — aquilo comparava outra coisa (o campo usado como
 * aproximação no relatório de vendas, não a coluna do relatório manual de
 * estoque). Não vale mais como argumento contra TIPO=11.
 *
 * ⚠️ PERFORMANCE: NÃO fazer JOIN com NBS.VEICULOS (testado: 60-150+s pro
 * JOIN por CHASSI_RESUMIDO+COD_EMPRESA). E NÃO trazer linhas cruas: todos os
 * códigos TIPO=11 somam ~2,8 milhões de linhas (~18s, memória demais pro
 * sync). A agregação (SUM/GROUP BY) é feita no Oracle — volta uma linha por
 * chassi+empresa; o cruzamento com os veículos continua em memória via Map
 * (construirMapaValoriza + buscarValoriza).
 */
export const TIPO_CUSTO_GANHOS_INDIRETOS = 11;

export const SQL_SELECT_CUSTOS_VALORIZA = `
  SELECT CHASSI_RESUMIDO, COD_EMPRESA, SUM(VALOR_FINAL) AS VALOR_FINAL
  FROM NBS.VEICULOS_CUSTOS_ESPECIFICOS
  WHERE CODIGO_CUSTO IN (
    SELECT CODIGO_CUSTO FROM NBS.CUSTOS_ESPECIFICOS WHERE TIPO = ${TIPO_CUSTO_GANHOS_INDIRETOS}
  )
    AND VALOR_FINAL <> 0
  GROUP BY CHASSI_RESUMIDO, COD_EMPRESA
`;

export type LinhaCustoValoriza = {
  chassiResumido: string;
  codEmpresa: number;
  valorFinal: number;
};

/**
 * Chave de busca do Map de valoriza — mesma regra de "loja atual" usada no
 * resto do projeto (COALESCE(NULLIF(COD_EMPRESA_ATUAL,0), COD_EMPRESA)) já
 * resolvida pelo chamador antes de montar a chave. Função isolada pra
 * garantir que construção do Map e busca usem EXATAMENTE a mesma regra.
 */
export function chaveValoriza(chassiResumido: string, codEmpresa: number): string {
  return `${chassiResumido}|${codEmpresa}`;
}

/**
 * Constrói o Map chassi+empresa -> soma de VALOR_FINAL a partir das linhas
 * de NBS.VEICULOS_CUSTOS_ESPECIFICOS (TIPO=11, já agregadas por
 * chassi+empresa no SQL). Soma de novo por segurança: linhas repetidas da
 * mesma chave (ex.: CHASSI_RESUMIDO com espaço que o trim unifica) somam em
 * vez de sobrescrever. Função pura, testável sem Oracle.
 */
export function construirMapaValoriza(linhas: LinhaCustoValoriza[]): Map<string, number> {
  const mapa = new Map<string, number>();
  for (const l of linhas) {
    if (!l.chassiResumido) continue;
    const chave = chaveValoriza(l.chassiResumido, l.codEmpresa);
    mapa.set(chave, (mapa.get(chave) ?? 0) + l.valorFinal);
  }
  return mapa;
}

/**
 * Busca o valoriza de um veículo no Map. Ausência de entrada no Map = fato
 * conhecido (esse chassi+empresa não tem bônus aplicado) => 0, nunca null.
 * chassiResumido/codEmpresa ausentes (dado de origem incompleto) também
 * caem em 0 — não dá pra buscar sem chave, e nesse caso é "não sabemos" na
 * prática, mas o contrato do campo é sempre number, nunca null.
 */
export function buscarValoriza(
  mapa: Map<string, number>,
  chassiResumido: string | null | undefined,
  codEmpresa: number | null | undefined,
): number {
  if (!chassiResumido || codEmpresa === null || codEmpresa === undefined) return 0;
  return mapa.get(chaveValoriza(chassiResumido, codEmpresa)) ?? 0;
}

function asStr(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
}

function asNum(v: unknown): number {
  if (v === null || v === undefined || v === "") return 0;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Roda a query (agregada, sem JOIN — ver aviso de performance acima) contra o Oracle e
 * monta o Map pronto pra uso em mapearVeiculos/mapearVendas. Único ponto
 * desse módulo que toca o banco — o resto é lógica pura.
 */
export async function carregarMapaValoriza(conn: Connection): Promise<Map<string, number>> {
  const result = await conn.execute(SQL_SELECT_CUSTOS_VALORIZA);
  const rows = (result.rows ?? []) as Record<string, unknown>[];

  const linhas: LinhaCustoValoriza[] = [];
  for (const row of rows) {
    const chassiResumido = asStr(row.CHASSI_RESUMIDO);
    const codEmpresa = asNum(row.COD_EMPRESA);
    if (!chassiResumido) continue;
    linhas.push({ chassiResumido, codEmpresa, valorFinal: asNum(row.VALOR_FINAL) });
  }

  return construirMapaValoriza(linhas);
}
