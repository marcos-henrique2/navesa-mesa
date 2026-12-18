/**
 * Rate limit do /api/chat usando Upstash Redis (sliding window).
 *
 * Por quê:
 *   O handler tenta 4 providers de IA em sequência → 1 request × 4 providers
 *   = 4× consumo de quota. Sem rate limit, qualquer user (ou conta comprometida)
 *   pode queimar todas as quotas gratuitas em minutos.
 *
 * Limite:
 *   10 requests/minuto por user (sliding window). Generoso pra uso humano
 *   normal, mas previne abuso/script.
 *
 * Fallback (fail-closed):
 *   Se UPSTASH_REDIS_REST_URL/TOKEN não setados, ou o Upstash der erro, o
 *   limite cai num contador em memória por user (LIMITE_MEMORIA req/min).
 *   É por instância do servidor (cada instância serverless conta separado),
 *   mas nunca libera sem limite.
 *
 * Como configurar:
 *   1. Criar conta grátis em https://console.upstash.com
 *   2. Create Database → Redis (qualquer região perto, free tier dá 10k req/dia)
 *   3. Copiar REST URL e REST TOKEN da aba "REST API"
 *   4. Adicionar UPSTASH_REDIS_REST_URL e UPSTASH_REDIS_REST_TOKEN no .env.local
 *      (e no Vercel Project Settings → Environment Variables)
 */
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

function criarRateLimit(): Ratelimit | null {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    console.warn(
      "[ratelimit] UPSTASH_REDIS_REST_URL/TOKEN não configurados — usando limite em memória por instância. " +
        "Configure em https://console.upstash.com pra ativar o limite distribuído.",
    );
    return null;
  }
  const redis = new Redis({ url, token });
  return new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(10, "1 m"),
    analytics: true,
    prefix: "navesa-mesa:chat",
  });
}

// Singleton — uma instância por processo, não recria a cada request.
// `undefined` = ainda não inicializado, `null` = inicializado mas sem env vars.
let _limiter: Ratelimit | null | undefined;

export function getRateLimiter(): Ratelimit | null {
  if (_limiter === undefined) _limiter = criarRateLimit();
  return _limiter;
}

// ---------------------------------------------------------------------------
// Fallback em memória (sem Upstash ou Upstash fora do ar)
// ---------------------------------------------------------------------------

export const LIMITE_MEMORIA = 20;
export const JANELA_MEMORIA_MS = 60_000;
/** Teto de chaves no mapa — evita crescer sem limite se muitos ids aparecerem. */
const MAX_CHAVES_MEMORIA = 10_000;

export type ResultadoLimite = { success: boolean; limit: number; remaining: number; reset: number };

/** user id → instantes (epoch ms) das requisições dentro da janela. */
const _janelas = new Map<string, number[]>();

/** Janela deslizante em memória: até `LIMITE_MEMORIA` requisições por `JANELA_MEMORIA_MS` por chave. */
export function limitarEmMemoria(chave: string, agora: number = Date.now()): ResultadoLimite {
  const desde = agora - JANELA_MEMORIA_MS;
  const recentes = (_janelas.get(chave) ?? []).filter((t) => t > desde);
  const success = recentes.length < LIMITE_MEMORIA;
  if (success) recentes.push(agora);

  if (!_janelas.has(chave) && _janelas.size >= MAX_CHAVES_MEMORIA) {
    for (const [k, ts] of _janelas) {
      if (ts.every((t) => t <= desde)) _janelas.delete(k);
    }
    if (_janelas.size >= MAX_CHAVES_MEMORIA) {
      const maisAntiga = _janelas.keys().next().value;
      if (maisAntiga !== undefined) _janelas.delete(maisAntiga);
    }
  }
  _janelas.set(chave, recentes);

  return {
    success,
    limit: LIMITE_MEMORIA,
    remaining: Math.max(0, LIMITE_MEMORIA - recentes.length),
    reset: (recentes[0] ?? agora) + JANELA_MEMORIA_MS,
  };
}

/** Só para testes: zera os contadores em memória. */
export function _zerarLimiteEmMemoria(): void {
  _janelas.clear();
}

/**
 * Aplica o rate limit do chat: Upstash quando configurado; sem Upstash, com
 * erro ou em timeout nele, cai no contador em memória (nunca libera sem limite).
 */
export async function aplicarRateLimit(
  chave: string,
  limiter: Pick<Ratelimit, "limit"> | null = getRateLimiter(),
): Promise<ResultadoLimite> {
  if (!limiter) return limitarEmMemoria(chave);
  try {
    const { success, limit, remaining, reset, reason } = await limiter.limit(chave);
    // Upstash em timeout responde success:true sem lançar erro — é falha, não liberação.
    if (reason === "timeout") {
      console.error("[ratelimit] Upstash em timeout — usando limite em memória");
      return limitarEmMemoria(chave);
    }
    return { success, limit, remaining, reset };
  } catch (err) {
    console.error("[ratelimit] Erro consultando Upstash — usando limite em memória:", err);
    return limitarEmMemoria(chave);
  }
}
