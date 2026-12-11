/**
 * Lotes do import de avaliações AA (leve: sem a lib xlsx, pode ir em qualquer bundle).
 */
import type { LinhaAA } from "@/lib/aa/parser-avaliacoes";

export async function sha256Hex(dados: ArrayBuffer | Uint8Array): Promise<string> {
  const bytes = dados instanceof Uint8Array ? dados : new Uint8Array(dados);
  const copia = new Uint8Array(bytes.byteLength);
  copia.set(bytes);
  const h = await crypto.subtle.digest("SHA-256", copia.buffer);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
/** Linhas por chamada de `aa_importar_avaliacoes` (o banco aceita até 50.000; lotes evitam timeout). */
export const LOTE_IMPORT_AA = 2000;

export type LoteImportAA = { arquivo_nome: string; semente_sha: string | null; linhas: LinhaAA[] };

/**
 * Divide o import em lotes. A RPC deduplica pelo sha256 do arquivo, então cada lote precisa do
 * seu: arquivo de 1 lote usa o sha do arquivo (igual a antes); com vários, cada lote usa o sha de
 * "<sha>:<i>/<n>" (`semente_sha`), estável — reimportar o mesmo arquivo continua idempotente.
 * Cada lote dispara o diff 'aa' do banco (custo aceito: arquivos reais têm ~1.300 linhas = 1 lote).
 */
export function planejarLotesAA(arquivoNome: string, sha: string, linhas: readonly LinhaAA[], tamanho = LOTE_IMPORT_AA): LoteImportAA[] {
  const n = Math.max(1, Math.ceil(linhas.length / tamanho));
  if (n === 1) return [{ arquivo_nome: arquivoNome, semente_sha: null, linhas: [...linhas] }];
  const out: LoteImportAA[] = [];
  for (let i = 0; i < n; i++) {
    out.push({
      arquivo_nome: `${arquivoNome} (parte ${i + 1}/${n})`,
      semente_sha: `${sha}:${i + 1}/${n}`,
      linhas: linhas.slice(i * tamanho, (i + 1) * tamanho),
    });
  }
  return out;
}
