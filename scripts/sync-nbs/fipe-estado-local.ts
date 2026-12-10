import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CacheStorageLike } from "@/lib/fipe/service";
import type { FipeTentativa } from "@/lib/fipe/batch";

/**
 * Estado LOCAL do bloco FIPE do sync, persistido em disco entre as rodadas de 2h.
 *
 * Dois arquivos na pasta do script (ambos cobertos por `scripts/**\/*.local.*`
 * no .gitignore — são cache, não fonte da verdade; apagar é seguro):
 *
 * - `fipe-cache.local.json`: cache HTTP da API FIPE (marcas, modelos, anos e
 *   valores, chaveados por referência). Antes vivia só em memória e morria a
 *   cada rodada: toda execução re-baixava as mesmas listas e preços, e era isso
 *   que zerava a cota diária (500 req sem token) logo de manhã. Preço de uma
 *   referência é imutável, então o cache só é podado na virada do mês (feito
 *   pelo próprio `getReferenciaAtual`).
 * - `fipe-tentativas.local.json`: chassis que falharam sem gerar linha em
 *   `fipe_batch` (não achou marca/modelo/ano, preço implausível), pra que sejam
 *   retentados no máximo 1x/dia — ver `filtrarVeiculosPendentesFipe`.
 */
export const CAMINHO_CACHE_FIPE = resolve(process.cwd(), "scripts/sync-nbs/fipe-cache.local.json");
export const CAMINHO_TENTATIVAS_FIPE = resolve(process.cwd(), "scripts/sync-nbs/fipe-tentativas.local.json");

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Lê um JSON objeto do disco; arquivo ausente ou corrompido vira `{}` (é só cache). */
function lerJsonObjeto(caminho: string): Record<string, unknown> {
  if (!existsSync(caminho)) return {};
  try {
    const dados: unknown = JSON.parse(readFileSync(caminho, "utf-8"));
    return isRecord(dados) ? dados : {};
  } catch (err) {
    console.warn(`  (aviso) ${caminho} ilegível, começando vazio: ${err instanceof Error ? err.message : String(err)}`);
    return {};
  }
}

/** Grava via arquivo temporário + rename: uma queda no meio não deixa JSON pela metade. */
function gravarJsonAtomico(caminho: string, dados: unknown): void {
  // PID no nome: duas execuções simultâneas do sync (manual + agendada) não
  // escrevem no mesmo temporário.
  const tmp = `${caminho}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(dados), "utf-8");
  renameSync(tmp, caminho);
}

/** Cache HTTP da FIPE com a interface de `localStorage`, persistido num JSON. */
export class FipeCacheEmArquivo implements CacheStorageLike {
  private readonly dados = new Map<string, string>();

  constructor(private readonly caminho: string = CAMINHO_CACHE_FIPE) {
    for (const [k, v] of Object.entries(lerJsonObjeto(caminho))) {
      if (typeof v === "string") this.dados.set(k, v);
    }
  }

  getItem(key: string): string | null {
    return this.dados.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.dados.set(key, value);
  }
  removeItem(key: string): void {
    this.dados.delete(key);
  }
  key(index: number): string | null {
    return Array.from(this.dados.keys())[index] ?? null;
  }
  get length(): number {
    return this.dados.size;
  }

  salvar(): void {
    gravarJsonAtomico(this.caminho, Object.fromEntries(this.dados));
  }
}

export function lerTentativasFipe(caminho: string = CAMINHO_TENTATIVAS_FIPE): Record<string, FipeTentativa> {
  const out: Record<string, FipeTentativa> = {};
  for (const [chassi, t] of Object.entries(lerJsonObjeto(caminho))) {
    if (isRecord(t) && typeof t.refCod === "number" && typeof t.em === "string") {
      out[chassi] = { refCod: t.refCod, em: t.em };
    }
  }
  return out;
}

export function gravarTentativasFipe(
  tentativas: Record<string, FipeTentativa>,
  caminho: string = CAMINHO_TENTATIVAS_FIPE,
): void {
  gravarJsonAtomico(caminho, tentativas);
}
