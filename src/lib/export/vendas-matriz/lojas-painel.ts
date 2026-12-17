/**
 * Abas por loja do painel de Vendas (/vendas-usados-matriz): quais lojas aparecem e a
 * loja escolhida na URL (`?loja=31`). Puro, sem React — testável.
 */

import type { VendaParsed } from "@/lib/parsers/tipos-nbs";
import { isLojaIgnorada } from "@/lib/config/lojas-ignoradas";
import { COD_EMPRESA_MATRIZ, isNomeAutoAvaliar } from "@/lib/export/vendas-matriz/tipos";
import { FILTROS_VAZIOS, escreverEstadoUrl, type AbaPainel } from "@/lib/export/vendas-matriz/filtrar-vendas";
import { RECORTE_VAZIO, comRecorteNaUrl } from "@/lib/export/vendas-matriz/filtro-rapido";

export const ROTA_PAINEL_VENDAS = "/vendas-usados-matriz";

/** Sem `?loja` na URL, o painel abre na Matriz. */
export const COD_EMPRESA_PADRAO = COD_EMPRESA_MATRIZ;

export type LojaPainel = { cod: number; nome: string; qtd: number };

/**
 * Lojas com pelo menos 1 venda no ANO `ano` (calendário de Brasília, mesmo recorte de
 * `montarLinhasAno`), da que mais vende para a que menos vende (empate: menor código
 * primeiro). Agrupa por `cod_empresa`; o nome vem de `nomeLoja` (cadastro de lojas), nunca
 * de `empresa_nome`, que muda de venda pra venda no mesmo código. Lojas ignoradas ficam fora.
 */
export function lojasComVendaNoAno(
  vendas: readonly Pick<VendaParsed, "cod_empresa" | "data_venda">[],
  ano: number,
  nomeLoja: (cod: number) => string,
): LojaPainel[] {
  const ini = new Date(`${ano}-01-01T00:00:00-03:00`).getTime();
  const fim = new Date(`${ano + 1}-01-01T00:00:00-03:00`).getTime();
  const qtdPorLoja = new Map<number, number>();
  for (const v of vendas) {
    if (v.data_venda == null || isLojaIgnorada(v.cod_empresa)) continue;
    const t = v.data_venda.getTime();
    if (t < ini || t >= fim) continue;
    qtdPorLoja.set(v.cod_empresa, (qtdPorLoja.get(v.cod_empresa) ?? 0) + 1);
  }
  return [...qtdPorLoja]
    .map(([cod, qtd]) => ({ cod, nome: nomeLoja(cod), qtd }))
    .sort((a, b) => b.qtd - a.qtd || a.cod - b.cod);
}

/** `?loja=31` → 31. Ausente, inválido ou loja ignorada → `null` (o painel usa `COD_EMPRESA_PADRAO`). */
export function lerLojaUrl(sp: URLSearchParams): number | null {
  const raw = sp.get("loja");
  if (raw == null || !/^\d{1,6}$/.test(raw)) return null;
  const cod = Number(raw);
  return cod > 0 && !isLojaIgnorada(cod) ? cod : null;
}

/**
 * Nome da loja no painel e no Excel: 1º o cadastro de lojas; 2º o nome que veio com as vendas
 * (`BaseVendasMatriz.nomePorCodEmpresa` — fora do DataGate o cadastro pode ter só a semente);
 * 3º "Loja N". Os dois nomes passam pelo mesmo trato do cadastro (`trim`); o da base perde
 * ainda um prefixo com o próprio código ("31 CIAASA FORD" → "CIAASA FORD"), que só repete a loja.
 */
export function nomeLojaPainel(
  cod: number,
  cadastro: Readonly<Record<number, { nome?: string | null } | undefined>>,
  nomesBase?: ReadonlyMap<number, string> | null,
): string {
  const doCadastro = cadastro[cod]?.nome?.trim();
  if (doCadastro) return doCadastro;
  const daBase = nomesBase?.get(cod)?.trim().replace(new RegExp(`^0*${cod}\\s*[-–]?\\s+`), "").trim();
  return daBase ? daBase : `Loja ${cod}`;
}

/** Põe a loja na frente de uma query pronta ("" ou "?a=1"). A loja padrão não vai pra URL. */
export function comLojaNaUrl(query: string, loja: number): string {
  if (loja === COD_EMPRESA_PADRAO) return query;
  const resto = new URLSearchParams(query);
  resto.delete("loja");
  const sp = new URLSearchParams({ loja: String(loja) });
  for (const [k, v] of resto) sp.append(k, v);
  return `?${sp.toString()}`;
}

/**
 * Link pro painel já na loja (mês corrente), na aba `aba` e, se vier, com o recorte do
 * vendedor (`rv`, mesma chave de `chaveVendedor`: nome sem espaços nas pontas). Nome vazio
 * ou do Auto Avaliar não vira recorte — só abre a aba. Loja ignorada → `null` (sem link).
 * Usa os MESMOS escritores de URL do painel (`escreverEstadoUrl`, `comRecorteNaUrl`, `comLojaNaUrl`).
 */
export function urlPainelVendas(o: { loja: number; aba?: AbaPainel; vendedorNome?: string | null }): string | null {
  if (isLojaIgnorada(o.loja)) return null;
  const nome = o.vendedorNome?.trim() ?? "";
  const vendedor = nome !== "" && !isNomeAutoAvaliar(nome) ? nome : null;
  const query = escreverEstadoUrl({ mes: null, aba: o.aba ?? "resumo", filtros: FILTROS_VAZIOS });
  return `${ROTA_PAINEL_VENDAS}${comLojaNaUrl(comRecorteNaUrl(query, { ...RECORTE_VAZIO, vendedor }), o.loja)}`;
}
