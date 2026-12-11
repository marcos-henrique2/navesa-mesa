/**
 * Corridas de requisição (PURO): só a resposta da ÚLTIMA requisição vale; as anteriores são
 * descartadas mesmo que cheguem depois. E um tempo-limite que resolve com um valor de reserva.
 */

export type UltimaRequisicao = { nova: () => number; ehAtual: (n: number) => boolean; cancelar: () => void };

export function criarUltimaRequisicao(): UltimaRequisicao {
  let atual = 0;
  return {
    nova: () => ++atual,
    ehAtual: (n) => n === atual,
    /** Invalida a que está em andamento (ex.: modal fechou). */
    cancelar: () => {
      atual++;
    },
  };
}

/** Resolve com `reserva` se `p` não terminar em `ms` (e chama `aoEstourar`, ex.: abortar o fetch). */
export function comTempoLimite<T>(p: Promise<T>, ms: number, reserva: T, aoEstourar?: () => void): Promise<T> {
  return new Promise<T>((resolve) => {
    const t = setTimeout(() => {
      aoEstourar?.();
      resolve(reserva);
    }, ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      () => {
        clearTimeout(t);
        resolve(reserva);
      },
    );
  });
}
