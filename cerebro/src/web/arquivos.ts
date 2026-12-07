/**
 * Arquivos gerados pelo `exportar_planilha` (doc cerebro-servidor §2.3 e §6): ficam em
 * C:\ProgramData\NavesaCerebro\relatorios como `<id>.<ext>` + `<id>.json` (nome amigável,
 * formato, linhas). Id de 128 bits aleatório; nome do arquivo e caminho sempre do servidor.
 * Retenção: 30 dias (limpeza no boot e a cada 6 h).
 */
import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { InfoArquivo } from "@cerebro/contrato";

export const RETENCAO_ARQUIVOS_MS = 30 * 24 * 60 * 60_000;

const ID_OK = /^[a-f0-9]{32}$/;
export const idArquivoValido = (id: string): boolean => ID_OK.test(id);

export const TIPOS_MIME: Record<InfoArquivo["formato"], string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv; charset=utf-8",
};

function carimbo(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

export class RepoArquivos {
  constructor(private readonly dir: string, private readonly agora: () => Date = () => new Date()) {}

  async salvar(a: { nomeBase: string; formato: InfoArquivo["formato"]; conteudo: Buffer; linhas: number }): Promise<InfoArquivo> {
    await mkdir(this.dir, { recursive: true });
    const id = randomBytes(16).toString("hex");
    const base = a.nomeBase.replace(/[^a-z0-9-]/gi, "").slice(0, 60) || "planilha";
    const info: InfoArquivo = { id, nome: `${base}-${carimbo(this.agora())}.${a.formato}`, formato: a.formato, linhas: a.linhas };
    await writeFile(join(this.dir, `${id}.${a.formato}`), a.conteudo);
    await writeFile(join(this.dir, `${id}.json`), JSON.stringify(info), "utf8");
    return info;
  }

  /** `null` = id inválido ou arquivo inexistente/expirado. */
  async abrir(id: string): Promise<{ info: InfoArquivo; conteudo: Buffer } | null> {
    if (!idArquivoValido(id)) return null;
    try {
      const info = JSON.parse(await readFile(join(this.dir, `${id}.json`), "utf8")) as InfoArquivo;
      if (info.id !== id || (info.formato !== "xlsx" && info.formato !== "csv")) return null;
      return { info, conteudo: await readFile(join(this.dir, `${id}.${info.formato}`)) };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  }

  /** Apaga arquivos mais velhos que a retenção. Devolve quantos removeu. */
  async limpar(retencaoMs: number = RETENCAO_ARQUIVOS_MS): Promise<number> {
    let removidos = 0;
    let nomes: string[];
    try {
      nomes = await readdir(this.dir);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return 0;
      throw e;
    }
    const limite = this.agora().getTime() - retencaoMs;
    for (const n of nomes) {
      if (!/^[a-f0-9]{32}\.(xlsx|csv|json)$/.test(n)) continue;
      const p = join(this.dir, n);
      if ((await stat(p)).mtimeMs < limite) {
        await rm(p, { force: true });
        removidos++;
      }
    }
    return removidos;
  }
}

/** Content-Disposition com nome ASCII + filename* UTF-8 (RFC 6266). */
export function contentDisposition(nome: string): string {
  const ascii = nome.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(nome)}`;
}
