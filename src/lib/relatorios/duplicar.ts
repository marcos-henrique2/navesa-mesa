/**
 * DUPLICAR relatório: nome "(cópia)" sem colidir e cópia das marcações de carro (sem RPC nova).
 * Valores preenchidos não são copiados. Marcação de carro que saiu do estoque não é copiada
 * (o banco recusa "incluir" de carro fora de veiculos_atual).
 */
import type { CarroManual } from "@/lib/relatorios/membros";

/** "X (cópia)", "X (cópia 2)", … o primeiro que não está em `usados` (comparação sem caixa/espaços). */
export function nomeCopia(nome: string, usados: Iterable<string>, inicio = 1): string {
  const set = new Set([...usados].map((n) => n.trim().toLowerCase()));
  const base = nome.trim();
  for (let i = inicio; ; i++) {
    const candidato = i === 1 ? `${base} (cópia)` : `${base} (cópia ${i})`;
    if (!set.has(candidato.toLowerCase())) return candidato;
  }
}

/** Marcações que dá para copiar: só de carros ainda no estoque. */
export function marcacoesCopiaveis(manuais: Iterable<CarroManual>, chassisNoEstoque: ReadonlySet<string>): CarroManual[] {
  return [...manuais].filter((m) => chassisNoEstoque.has(m.chassi));
}

/** Executa `fn` em lotes de `n` em paralelo; devolve quantos falharam (não para no 1º erro). */
export async function emLotes<T>(itens: readonly T[], n: number, fn: (x: T) => Promise<void>): Promise<number> {
  let falhas = 0;
  for (let i = 0; i < itens.length; i += n) {
    const r = await Promise.allSettled(itens.slice(i, i + n).map(fn));
    falhas += r.filter((x) => x.status === "rejected").length;
  }
  return falhas;
}
