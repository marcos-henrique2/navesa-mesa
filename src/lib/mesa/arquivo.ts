"use client";

/** SHA-256 em hex (idempotência do upload e da conferência). */
export async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Arquivo escolhido em `/mesa` ("Subir planilha preenchida") e levado para
 * `/mesa/[rodada]/upload`. Vive em memória do módulo: a navegação do App
 * Router é client-side, e um F5 só faz o Marcos escolher o arquivo de novo.
 */
let pendente: { numero: number; arquivo: File } | null = null;

export function guardarArquivoPendente(numero: number, arquivo: File): void {
  pendente = { numero, arquivo };
}

export function retirarArquivoPendente(numero: number): File | null {
  if (!pendente || pendente.numero !== numero) return null;
  const a = pendente.arquivo;
  pendente = null;
  return a;
}
