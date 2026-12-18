import { randomUUID } from "node:crypto";
import * as Sentry from "@sentry/nextjs";
import { aplicarRateLimit } from "@/lib/ratelimit";
import { exigirPapel } from "@/lib/auth/papel";
import { MSG_CHAT_SEM_CONFIG, responderComProviders } from "@/lib/chat/providers";
import { validarCorpoChat } from "@/lib/chat/validar-corpo";
import {
  abrirStreamCerebro,
  lerBackend,
  lerConfigCerebro,
  mensagemErroCerebro,
  statusParaBrowser,
  type ChatBackend,
} from "@/lib/chat/cerebro-client";

/**
 * Chat IA. Ordem: auth Supabase + papel admin → rate limit → corpo validado → backend (docs/arquitetura/cerebro-claude.md §3.4).
 *
 * Só ADMIN (docs/arquitetura/acesso-por-perfil.md §5.2): LLM e cérebro leem dados de todas as
 * lojas sem o RLS do usuário. `exigirPapel` confere o papel no banco (`auth_papel`), não no JWT.
 *
 * Backend por env (só servidor):
 *   CHAT_BACKEND=providers (default) — DeepSeek/Groq/Gemini/Anthropic, comportamento histórico.
 *   CHAT_BACKEND=cerebro             — só o cérebro (Claude no Docker); erro vira resposta de erro.
 *   CHAT_BACKEND=auto                — cérebro; se falhar ANTES do primeiro texto, cai nos providers.
 *   CEREBRO_URL, CEREBRO_TOKEN, CEREBRO_TIMEOUT_MS (orçamento até o 1º texto, contado
 *   da chegada do request: 115000 no modo cerebro; 85000 — e no máximo isso — no auto,
 *   para o fallback caber no maxDuration).
 *
 * A aba/página "Chat IA" só aparece com CHAT_BACKEND=cerebro|auto (chatHabilitado).
 *
 * Rate limit:
 *   10 req/min por user (sliding window via Upstash Redis).
 *   Sem UPSTASH_REDIS_REST_URL/TOKEN, ou com erro no Upstash, cai no limite em
 *   memória (20 req/min por user, por instância) — nunca libera sem limite.
 */
export const runtime = "nodejs";
// 120s: teto total do cliente 115s (CEREBRO_TETO_TOTAL_MS). No auto o cérebro tem 85s
// para o 1º texto; o fallback nos providers usa o que sobra.
export const maxDuration = 120;

const json = (status: number, corpo: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json", ...headers } });


/**
 * Backend ativo, para o Chat.tsx decidir se precisa montar/enviar o bundle
 * (no modo `cerebro` o browser não manda bundle). Não expõe URL nem token.
 */
export async function GET() {
  const guarda = await exigirPapel("admin");
  if (!guarda.ok) return json(guarda.status, { error: guarda.mensagem });
  return json(200, { backend: lerBackend() satisfies ChatBackend });
}

export async function POST(req: Request) {
  const inicioMs = Date.now();
  try {
    // 1) Autenticação + papel admin — precisa do user.id pra chavear o rate limit.
    //    Sem user (401) ou sem papel admin (403), sai antes de gastar qualquer recurso.
    const guarda = await exigirPapel("admin");
    if (!guarda.ok) return json(guarda.status, { error: guarda.mensagem });
    const { user } = guarda;

    // 2) Rate limit por user: Upstash; sem ele (ou com erro), contador em memória.
    //    Bloqueia antes do parse do body e antes de instanciar providers.
    const { success, limit, remaining, reset } = await aplicarRateLimit(user.id);
    if (!success) {
      const retryAfter = Math.max(1, Math.ceil((reset - Date.now()) / 1000));
      return json(
        429,
        { error: `Limite de ${limit} mensagens por minuto atingido. Aguarde ${retryAfter}s.`, retryAfter },
        {
          "x-ratelimit-limit": String(limit),
          "x-ratelimit-remaining": String(remaining),
          "x-ratelimit-reset": String(reset),
          "retry-after": String(retryAfter),
        },
      );
    }

    // 3) Corpo validado (zod): nº de mensagens, tamanho de cada uma e do total.
    const corpo = validarCorpoChat(await req.text());
    if (!corpo.ok) {
      console.warn(`[chat] corpo inválido (400) user=${user.id}: ${corpo.motivo}`);
      return json(400, { error: corpo.erro });
    }
    const { body } = corpo;
    const backend = lerBackend();
    // `return await` dentro do try: erro dos providers vira o JSON 500 {error} do catch.
    if (backend === "providers") return await responderComProviders(body);

    // 4) Cérebro
    const config = lerConfigCerebro();
    if (!config) {
      if (backend === "auto") return await responderComProviders(body);
      console.error("[chat] CHAT_BACKEND=cerebro, mas CEREBRO_URL/CEREBRO_TOKEN não estão configurados no servidor.");
      return json(500, { error: MSG_CHAT_SEM_CONFIG });
    }

    const requestId = randomUUID();
    const r = await abrirStreamCerebro({ config, body, requestId, userId: user.id, signal: req.signal, inicioMs });
    if (r.ok) {
      return new Response(r.stream, {
        headers: {
          "content-type": "text/plain; charset=utf-8",
          "x-provider-usado": "cerebro",
          "x-request-id": requestId,
        },
      });
    }

    const log = r.erro.codigo === "token_invalido" || r.erro.codigo === "claude_nao_logado" ? console.error : console.warn;
    log(`[chat] cérebro falhou (${requestId}): ${r.erro.status} ${r.erro.codigo}`);
    if (backend === "auto") return await responderComProviders(body);

    return json(
      statusParaBrowser(r.erro),
      { error: mensagemErroCerebro(r.erro), codigo: r.erro.codigo, retryAfter: r.erro.retryAfter ?? null },
      {
        "x-provider-usado": "cerebro",
        "x-request-id": requestId,
        ...(r.erro.retryAfter ? { "retry-after": String(r.erro.retryAfter) } : {}),
      },
    );
  } catch (err) {
    // Detalhe técnico vai pro Sentry; o navegador recebe só a mensagem genérica.
    Sentry.captureException(err);
    return json(500, { error: "Não foi possível responder agora. Tente de novo em instantes." });
  }
}
