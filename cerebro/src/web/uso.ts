/**
 * Contador de uso diário (doc cerebro-servidor §2.4): `uso\AAAA-MM-DD.json` com perguntas e
 * tokens. A cota da assinatura é compartilhada com o Claude Code do Marcos: o contador ajuda a
 * enxergar o consumo e alimenta o limite opcional CEREBRO_MAX_PERGUNTAS_DIA.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isoDia } from "@cerebro/tools/comum";

export type UsoDia = { dia: string; perguntas: number; rapido: number; avancado: number; tokensEntrada: number; tokensSaida: number; erros: number };

const vazio = (dia: string): UsoDia => ({ dia, perguntas: 0, rapido: 0, avancado: 0, tokensEntrada: 0, tokensSaida: 0, erros: 0 });

export class RepoUso {
  private atual: UsoDia | null = null;
  private fila: Promise<unknown> = Promise.resolve();

  constructor(private readonly dir: string, private readonly agora: () => Date = () => new Date()) {}

  private serial<T>(f: () => Promise<T>): Promise<T> {
    const p = this.fila.then(f, f);
    this.fila = p.catch(() => {});
    return p;
  }

  private async carregar(): Promise<UsoDia> {
    const dia = isoDia(this.agora()) as string;
    if (this.atual?.dia === dia) return this.atual;
    await mkdir(this.dir, { recursive: true });
    try {
      this.atual = { ...vazio(dia), ...(JSON.parse(await readFile(join(this.dir, `${dia}.json`), "utf8")) as Partial<UsoDia>), dia };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      this.atual = vazio(dia);
    }
    return this.atual;
  }

  private async gravar(u: UsoDia): Promise<void> {
    const tmp = join(this.dir, `${u.dia}.json.tmp`);
    await writeFile(tmp, JSON.stringify(u), "utf8");
    await rename(tmp, join(this.dir, `${u.dia}.json`));
  }

  hoje(): Promise<UsoDia> {
    return this.serial(async () => ({ ...(await this.carregar()) }));
  }

  registrarPergunta(modo: "rapido" | "avancado"): Promise<UsoDia> {
    return this.serial(async () => {
      const u = await this.carregar();
      u.perguntas++;
      u[modo]++;
      await this.gravar(u);
      return { ...u };
    });
  }

  registrarFim(r: { entrada?: number; saida?: number; erro?: boolean }): Promise<void> {
    return this.serial(async () => {
      const u = await this.carregar();
      u.tokensEntrada += r.entrada ?? 0;
      u.tokensSaida += r.saida ?? 0;
      if (r.erro) u.erros++;
      await this.gravar(u);
    });
  }
}
