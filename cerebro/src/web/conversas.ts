/**
 * Histórico de conversas da UI (doc cerebro-servidor §2.3): um JSONL por conversa
 * (`<id>.jsonl`, uma mensagem por linha) + `indice.json` com título e datas.
 * Fica em C:\ProgramData\NavesaCerebro\conversas (ACL: só svc-cerebro e Admins).
 *
 * Ids são gerados aqui (128 bits aleatórios, hex) e validados por regex antes de virar
 * caminho: nada vindo da URL entra no nome de arquivo sem passar por `idValido`.
 * Escrita do índice: arquivo temporário + rename (não corrompe em queda no meio).
 * Operações serializadas por uma fila simples (um processo só escreve aqui).
 */
import { randomBytes } from "node:crypto";
import { appendFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { InfoArquivo } from "@cerebro/contrato";

export type Modo = "rapido" | "avancado";

export type MensagemConversa = {
  role: "user" | "assistant";
  texto: string;
  em: string;
  modo?: Modo;
  arquivos?: InfoArquivo[];
  /** Resposta que falhou: código do erro (a UI mostra a mensagem amigável). */
  erro?: { codigo: string; mensagem: string };
  usage?: { entrada: number; saida: number };
};

export type ResumoConversa = { id: string; titulo: string; criadaEm: string; atualizadaEm: string; mensagens: number };

const ID_OK = /^[a-f0-9]{32}$/;
export const idValido = (id: string): boolean => ID_OK.test(id);

export const TITULO_MAX = 80;

export function tituloDe(texto: string): string {
  const t = texto.replace(/\s+/g, " ").trim();
  return t.length > 60 ? `${t.slice(0, 57)}…` : t || "Nova conversa";
}

export class RepoConversas {
  private fila: Promise<unknown> = Promise.resolve();
  private indice: ResumoConversa[] | null = null;

  constructor(private readonly dir: string, private readonly agora: () => Date = () => new Date()) {}

  private serial<T>(f: () => Promise<T>): Promise<T> {
    const p = this.fila.then(f, f);
    this.fila = p.catch(() => {});
    return p;
  }

  private caminho(id: string): string {
    if (!idValido(id)) throw new Error("id de conversa inválido");
    return join(this.dir, `${id}.jsonl`);
  }

  private async carregarIndice(): Promise<ResumoConversa[]> {
    if (this.indice) return this.indice;
    await mkdir(this.dir, { recursive: true });
    try {
      const bruto = JSON.parse(await readFile(join(this.dir, "indice.json"), "utf8")) as unknown;
      this.indice = Array.isArray(bruto) ? (bruto as ResumoConversa[]).filter((c) => idValido(c.id)) : [];
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      this.indice = [];
    }
    return this.indice;
  }

  private async gravarIndice(): Promise<void> {
    const tmp = join(this.dir, `indice.json.${process.pid}.tmp`);
    await writeFile(tmp, JSON.stringify(this.indice ?? []), "utf8");
    await rename(tmp, join(this.dir, "indice.json"));
  }

  listar(): Promise<ResumoConversa[]> {
    return this.serial(async () =>
      [...(await this.carregarIndice())].sort((a, b) => b.atualizadaEm.localeCompare(a.atualizadaEm)));
  }

  obterResumo(id: string): Promise<ResumoConversa | null> {
    return this.serial(async () => (await this.carregarIndice()).find((c) => c.id === id) ?? null);
  }

  criar(titulo?: string): Promise<ResumoConversa> {
    return this.serial(async () => {
      const idx = await this.carregarIndice();
      const agora = this.agora().toISOString();
      const c: ResumoConversa = {
        id: randomBytes(16).toString("hex"),
        titulo: (titulo?.trim() || "Nova conversa").slice(0, TITULO_MAX),
        criadaEm: agora,
        atualizadaEm: agora,
        mensagens: 0,
      };
      await writeFile(this.caminho(c.id), "", "utf8");
      idx.push(c);
      await this.gravarIndice();
      return c;
    });
  }

  mensagens(id: string): Promise<MensagemConversa[] | null> {
    return this.serial(async () => {
      if (!(await this.carregarIndice()).some((c) => c.id === id)) return null;
      let bruto = "";
      try {
        bruto = await readFile(this.caminho(id), "utf8");
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
      const out: MensagemConversa[] = [];
      for (const linha of bruto.split("\n")) {
        if (!linha.trim()) continue;
        try {
          out.push(JSON.parse(linha) as MensagemConversa);
        } catch {
          // linha truncada por queda no meio da escrita: ignora
        }
      }
      return out;
    });
  }

  /** Acrescenta uma mensagem; a primeira do usuário vira título se a conversa ainda não tem. */
  acrescentar(id: string, m: MensagemConversa): Promise<boolean> {
    return this.serial(async () => {
      const c = (await this.carregarIndice()).find((x) => x.id === id);
      if (!c) return false;
      await appendFile(this.caminho(id), JSON.stringify(m) + "\n", "utf8");
      if (c.mensagens === 0 && m.role === "user" && c.titulo === "Nova conversa") c.titulo = tituloDe(m.texto);
      c.mensagens++;
      c.atualizadaEm = this.agora().toISOString();
      await this.gravarIndice();
      return true;
    });
  }

  renomear(id: string, titulo: string): Promise<boolean> {
    return this.serial(async () => {
      const c = (await this.carregarIndice()).find((x) => x.id === id);
      if (!c) return false;
      c.titulo = titulo.trim().slice(0, TITULO_MAX) || c.titulo;
      await this.gravarIndice();
      return true;
    });
  }

  apagar(id: string): Promise<boolean> {
    return this.serial(async () => {
      const idx = await this.carregarIndice();
      const i = idx.findIndex((x) => x.id === id);
      if (i < 0) return false;
      idx.splice(i, 1);
      await this.gravarIndice();
      await rm(this.caminho(id), { force: true });
      return true;
    });
  }
}
