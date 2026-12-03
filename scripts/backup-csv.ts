/**
 * Peças puras do backup em CSV (scripts/backup-veiculos.ts) — separadas pra teste.
 *
 * CSV no padrão do `COPY ... CSV HEADER` do Postgres, pra dar pra reimportar com
 * `\copy tabela from 'arquivo.csv' csv header`:
 *   - NULL           → campo vazio sem aspas
 *   - string vazia   → `""` (distingue de NULL)
 *   - campo com `,` `"` CR LF ou espaço nas pontas → entre aspas, `"` vira `""`
 *   - objeto/array (jsonb) → JSON.stringify e as mesmas regras
 * Linhas terminam em `\n`.
 */

export type Linha = Record<string, unknown>;

export function campoCsv(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = typeof v === "object" ? JSON.stringify(v) : String(v);
  if (s === "") return '""';
  if (/[",\r\n]/.test(s) || s !== s.trim()) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function linhaCsv(valores: readonly unknown[]): string {
  return valores.map(campoCsv).join(",") + "\n";
}

/** Busca a próxima página: linhas com id > `aposId`, ordenadas por id, no máximo `lote`. */
export type BuscarPagina = (aposId: number | null, lote: number) => Promise<Linha[]>;

export type ResultadoExportacao = { linhas: number; colunas: string[]; ultimoId: number | null };

/**
 * Paginação keyset por `id` (não usa OFFSET: estável e barata em tabela grande).
 * Para só quando a página volta VAZIA — o PostgREST do Supabase corta em 1.000 linhas
 * (db-max-rows) mesmo pedindo 5.000, então "página menor que o lote" não significa fim.
 * O cabeçalho vem das chaves da 1ª linha; linha com colunas diferentes aborta.
 */
export async function exportarTabela(
  buscar: BuscarPagina,
  escrever: (texto: string) => Promise<void>,
  lote = 5000,
): Promise<ResultadoExportacao> {
  let colunas: string[] | null = null;
  let ultimoId: number | null = null;
  let linhas = 0;

  for (;;) {
    const pagina = await buscar(ultimoId, lote);
    if (pagina.length === 0) break;

    if (colunas === null) {
      colunas = Object.keys(pagina[0]);
      if (!colunas.includes("id")) throw new Error("tabela sem coluna id — paginação keyset impossível");
      await escrever(linhaCsv(colunas));
    }

    let bloco = "";
    for (const r of pagina) {
      const chaves = Object.keys(r);
      if (chaves.length !== colunas.length || chaves.some((c, i) => c !== colunas![i])) {
        throw new Error(`linha id=${String(r.id)} com colunas diferentes do cabeçalho`);
      }
      const id = Number(r.id);
      if (!Number.isFinite(id) || (ultimoId !== null && id <= ultimoId)) {
        throw new Error(`id fora de ordem ou inválido na paginação: ${String(r.id)} após ${String(ultimoId)}`);
      }
      ultimoId = id;
      bloco += linhaCsv(colunas.map((c) => r[c]));
    }
    await escrever(bloco);
    linhas += pagina.length;
  }

  return { linhas, colunas: colunas ?? [], ultimoId };
}

/** Pasta padrão: <home>\Documents\backup-navesa-mesa\AAAA-MM-DD (data de Brasília). */
export function dataBrasilia(agora: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(agora);
}
