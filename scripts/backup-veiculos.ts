/**
 * Backup SOMENTE LEITURA de `veiculos` e `estoque_snapshots` em CSV (com cabeçalho),
 * pra antes da poda de snapshots (migration 055, passo 1 do roteiro). Não precisa de
 * psql nem Docker: usa o mesmo cliente Supabase service_role do sync NBS.
 *
 * Uso (raiz do repositório, Node 22):
 *   npx tsx scripts/backup-veiculos.ts                     # pasta padrão
 *   npx tsx scripts/backup-veiculos.ts "D:\backup\pasta"   # outra pasta
 *
 * Pasta padrão: <home>\Documents\backup-navesa-mesa\<AAAA-MM-DD>.
 * Credenciais: SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY de .env.nbs-sync.local (nunca
 * impressas). Não sobrescreve CSV existente. No fim compara linhas exportadas com
 * count(*) do banco e sai com código 1 se divergir. Rode fora das horas pares (o sync
 * grava snapshot novo e mudaria a contagem no meio).
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { mkdir, open } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { dataBrasilia, exportarTabela, type Linha } from "./backup-csv";

const TABELAS = ["estoque_snapshots", "veiculos"] as const;
const LOTE = 5000;

function carregarCredenciais(): { url: string; chave: string } {
  const caminho = resolve(process.cwd(), ".env.nbs-sync.local");
  try {
    process.loadEnvFile(caminho);
  } catch {
    throw new Error(`Não achei ${caminho}. Rode o comando na raiz do repositório navesa-mesa.`);
  }
  const url = process.env.SUPABASE_URL;
  const chave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !chave) throw new Error("SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY ausentes em .env.nbs-sync.local.");
  return { url, chave };
}

async function contar(sb: SupabaseClient, tabela: string): Promise<number> {
  const { count, error } = await sb.from(tabela).select("id", { count: "exact", head: true });
  if (error) throw new Error(`count(*) de ${tabela}: ${error.message}`);
  return count ?? 0;
}

async function exportar(sb: SupabaseClient, tabela: string, arquivo: string): Promise<number> {
  const fh = await open(arquivo, "wx"); // falha se já existir: nunca sobrescreve backup
  try {
    let paginas = 0;
    const r = await exportarTabela(
      async (aposId, lote) => {
        let q = sb.from(tabela).select("*");
        if (aposId !== null) q = q.gt("id", aposId);
        const { data, error } = await q.order("id", { ascending: true }).limit(lote);
        if (error) throw new Error(`leitura de ${tabela} após id ${String(aposId)}: ${error.message}`);
        paginas += 1;
        if (paginas % 50 === 0) process.stdout.write(`  ${tabela}: ${paginas} páginas...\n`);
        return (data ?? []) as Linha[];
      },
      async (texto) => {
        await fh.write(texto, null, "utf8");
      },
      LOTE,
    );
    return r.linhas;
  } finally {
    await fh.close();
  }
}

async function main(): Promise<void> {
  const pasta = resolve(process.argv[2] ?? join(homedir(), "Documents", "backup-navesa-mesa", dataBrasilia()));
  const { url, chave } = carregarCredenciais();
  const sb = createClient(url, chave, { auth: { persistSession: false } });

  await mkdir(pasta, { recursive: true });
  console.log(`=== Backup somente leitura → ${pasta} ===`);

  const resumo: { tabela: string; exportadas: number; banco: number }[] = [];
  for (const tabela of TABELAS) {
    const arquivo = join(pasta, `${tabela}.csv`);
    console.log(`\n${tabela} → ${arquivo}`);
    const exportadas = await exportar(sb, tabela, arquivo);
    const banco = await contar(sb, tabela);
    resumo.push({ tabela, exportadas, banco });
  }

  console.log("\nTabela               exportadas   count(*) banco");
  let ok = true;
  for (const r of resumo) {
    const igual = r.exportadas === r.banco;
    ok &&= igual;
    console.log(
      `${r.tabela.padEnd(20)} ${String(r.exportadas).padStart(10)}   ${String(r.banco).padStart(10)}   ${igual ? "OK" : "DIVERGE"}`,
    );
  }
  if (!ok) {
    console.error("\nFALHOU: contagem exportada diferente do banco. Rode de novo fora das horas pares, em outra pasta.");
    process.exitCode = 1;
    return;
  }
  console.log("\nOK: backup completo e conferido.");
}

main().catch((err: unknown) => {
  console.error(`\nFALHOU: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
