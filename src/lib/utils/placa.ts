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

/**
 * Busca parcial de placa: normaliza ambos os lados (maiúsculas, sem hífen/
 * espaço) e testa substring. Tolerante a formato — "QKF2016" casa com
 * "QKF-2016" e "qkf" casa com ambos.
 *
 * Termo vazio casa com tudo (filtro inativo).
 */
export function placaCasa(placaCarro: string | null | undefined, termoBusca: string): boolean {
  const termo = normalizarPlaca(termoBusca);
  if (termo === "") return true;
  return normalizarPlaca(placaCarro).includes(termo);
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
