/**
 * "Carga falsa" de vendas/custos — decisão PURA, fora do store pra ser testável.
 *
 * Com a sessão ainda não aplicada no cliente, o RLS devolve `[]` SEM erro. O
 * sinal: vendas e custos zerados enquanto o estoque veio cheio. O store faz um
 * retry único; se o retry também voltar suspeito, as vendas NÃO são "zero de
 * verdade" — a tela mostra erro com "Tentar de novo" em vez do vazio.
 */
export type ContagemCarga = { vendas: number; custos: number; veiculos: number };

export function cargaSuspeita({ vendas, custos, veiculos }: ContagemCarga): boolean {
  return vendas === 0 && custos === 0 && veiculos > 0;
}

/**
 * Resultado final depois do retry: `true` só quando a 1ª carga foi suspeita e o
 * retry (se houve) continuou suspeito. Sem retry (`null`) vale a 1ª carga.
 */
export function vendasSuspeitasAposRetry(
  inicial: ContagemCarga,
  retry: Pick<ContagemCarga, "vendas" | "custos"> | null,
): boolean {
  if (!cargaSuspeita(inicial)) return false;
  if (retry === null) return true;
  return cargaSuspeita({ ...retry, veiculos: inicial.veiculos });
}
