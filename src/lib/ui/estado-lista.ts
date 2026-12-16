/**
 * Estado de uma lista carregada do banco — decisão PURA, testável sem browser.
 *
 * Regra (auditoria UX, achado 4): falha de carga NUNCA vira lista vazia. Uma
 * falha que parece "não tem nada" leva a decisão errada. Por isso o erro tem
 * precedência sobre o vazio: com `erro` presente, o resultado é "erro" mesmo
 * que a lista esteja zerada (o zero não é confiável).
 *
 * - "carregando": a carga está em curso.
 * - "erro": a carga falhou — mostrar mensagem persistente + "Tentar de novo".
 * - "vazio": a carga deu certo e veio zero.
 * - "vazio-filtro": há dados, mas os filtros esconderam todos.
 * - "ok": há linhas para mostrar.
 */
export type EstadoLista = "carregando" | "erro" | "vazio" | "vazio-filtro" | "ok";

export function estadoDaLista({
  carregando,
  erro,
  total,
  totalFiltrado,
}: {
  carregando: boolean;
  erro: string | null;
  total: number;
  totalFiltrado: number;
}): EstadoLista {
  if (carregando) return "carregando";
  if (erro !== null) return "erro";
  if (total === 0) return "vazio";
  if (totalFiltrado === 0) return "vazio-filtro";
  return "ok";
}

/** Mensagem legível de um erro capturado (Error, string ou outro). */
export function mensagemDeErro(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
