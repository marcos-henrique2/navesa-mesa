/**
 * O que vai para a área de transferência na lista de publicação (decisão A5).
 * Mínimo e Compre por: SÓ dígitos ("55000"), sem "R$" nem ponto, para colar
 * no campo numérico do Auto Avaliar. Centavos, se houver, com vírgula.
 */

import { centavos } from "@/lib/mesa/tipos";

export function valorParaCopia(valor: number): string {
  const c = centavos(valor);
  const inteiro = Math.trunc(c / 100);
  const resto = Math.abs(c % 100);
  return resto === 0 ? String(inteiro) : `${inteiro},${String(resto).padStart(2, "0")}`;
}

/** Placa como o portal espera: maiúscula, sem espaço nem hífen. */
export function placaParaCopia(placa: string): string {
  return placa.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export type CampoCopia = 1 | 2 | 3 | 4;

/** Tecla → campo (atalhos 1–4 na ordem do formulário do AA). */
export function campoDaTecla(tecla: string): CampoCopia | null {
  return tecla === "1" || tecla === "2" || tecla === "3" || tecla === "4" ? (Number(tecla) as CampoCopia) : null;
}

export type AcaoTeclado = { tipo: "copiar"; campo: CampoCopia } | { tipo: "ja_subi" } | { tipo: "proximo" } | { tipo: "anterior" } | { tipo: "desfazer" };

/** Mapa de atalhos da publicação (1–4, Enter, J/K, U). */
export function acaoDaTecla(tecla: string): AcaoTeclado | null {
  const campo = campoDaTecla(tecla);
  if (campo) return { tipo: "copiar", campo };
  if (tecla === "Enter") return { tipo: "ja_subi" };
  const t = tecla.toLowerCase();
  if (t === "j") return { tipo: "proximo" };
  if (t === "k") return { tipo: "anterior" };
  if (t === "u") return { tipo: "desfazer" };
  return null;
}
