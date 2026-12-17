/**
 * Normaliza placa pra forma canônica: maiúsculas, SÓ alfanumérico.
 * Tolera variações de formato (antigo "ABC-1234" ou Mercosul "ABC1D23").
 *
 * Usado em joins entre tabelas onde a mesma placa pode vir formatada de
 * formas diferentes (ex: relatório PDF do NBS salva sem hífen, mas o
 * XLSX de estoque salva com hífen).
 *
 * IMPORTANTE: remove TODO caractere não-alfanumérico (não só espaço/hífen)
 * pra bater byte-a-byte com a expressão SQL de placa normalizada usada nos
 * índices/joins do Postgres: `regexp_replace(upper(placa),'[^A-Z0-9]','','g')`
 * (Fatia 2 — importador Auto Avaliar).
 */
export function normalizarPlaca(p: string | null | undefined): string {
  if (!p) return "";
  return p.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/**
 * Alias de `normalizarPlaca` pra uso com CHASSI (ou qualquer outro identificador
 * alfanumérico que precise da mesma normalização — maiúsculas, só alfanumérico).
 * Mesma função; só o nome, pra não confundir quem lê "normalizarPlaca(chassi)" achando
 * que é bug.
 */
export const normalizarIdentificador = normalizarPlaca;

/** Troca a letra A–J da posição `i` pelo dígito correspondente (A→0 … J→9). */
function letraParaDigito(s: string, i: number): string {
  return s.slice(0, i) + String(s.charCodeAt(i) - 65) + s.slice(i + 1);
}

/**
 * Forma canônica de uma placa COMPLETA normalizada pra comparação entre formatos: Mercosul
 * `LLLDLDD` com 5ª letra A–J vira o antigo `LLLDDDD` (OYP9I91 → OYP9891). O resto (placa antiga,
 * Mercosul com 5ª letra depois de J, lixo) volta igual. Só pra busca — não use como chave de join.
 */
export function placaCanonica(norm: string): string {
  return /^[A-Z]{3}\d[A-J]\d{2}$/.test(norm) ? letraParaDigito(norm, 4) : norm;
}

/**
 * Forma canônica de um termo de busca (PARCIAL) normalizado. Só mexe quando a posição da letra
 * Mercosul é inequívoca:
 * - começa com `LLLD` + letra A–J ("OYP9I", "OYP9I9", "OYP9I91") → a letra é o 5º caractere;
 * - termina em `DLDD` com até 3 letras antes ("9I91", "P9I91", "YP9I91") → numa placa de 7
 *   caracteres, `DLDD` só cabe nas posições 4–7.
 * Fora disso (termos curtos tipo "9I", "P9I9", ou "8G7") volta igual — trocar a letra ali daria
 * falso positivo.
 */
function termoCanonico(termo: string): string {
  if (/^[A-Z]{3}\d[A-J]\d{0,2}$/.test(termo)) return letraParaDigito(termo, 4);
  const m = /^([A-Z]{0,3})\d[A-J]\d{2}$/.exec(termo);
  if (m) return letraParaDigito(termo, m[1].length + 1);
  return termo;
}

/**
 * Busca parcial de placa: normaliza ambos os lados (maiúsculas, sem hífen/
 * espaço) e testa substring. Tolerante a formato — "QKF2016" casa com
 * "QKF-2016" e "qkf" casa com ambos. Tolerante também a antigo × Mercosul:
 * "OYP9I91" casa com "OYP-9891" e vice-versa, inclusive em termo parcial
 * ("OYP9I", "9I91", "9891") — ver `termoCanonico`.
 *
 * Termo vazio casa com tudo (filtro inativo).
 */
export function placaCasa(placaCarro: string | null | undefined, termoBusca: string): boolean {
  const termo = normalizarPlaca(termoBusca);
  if (termo === "") return true;
  const placa = normalizarPlaca(placaCarro);
  if (placa.includes(termo)) return true;
  return placaCanonica(placa).includes(termoCanonico(termo));
}

/**
 * A mesma placa no outro formato: antigo `LLLDDDD` ↔ Mercosul `LLLDLDD`, em que o 5º caractere
 * dígito d vira a letra 'A'+d (0→A … 9→J). Ex.: QKF8670 ↔ QKF8G70. Recebe placa NORMALIZADA;
 * `null` quando não é placa de 7 caracteres convertível (Mercosul com 5ª letra depois de J não
 * tem forma antiga).
 */
export function placaOutroFormato(norm: string): string | null {
  if (/^[A-Z]{3}\d{4}$/.test(norm)) return norm.slice(0, 4) + String.fromCharCode(65 + Number(norm[4])) + norm.slice(5);
  if (/^[A-Z]{3}\d[A-J]\d{2}$/.test(norm)) return norm.slice(0, 4) + String(norm.charCodeAt(4) - 65) + norm.slice(5);
  return null;
}
