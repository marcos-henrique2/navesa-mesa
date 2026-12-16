/**
 * Next.js instrumentation hook — registra o Sentry no servidor.
 *
 * Fica em `src/` porque, com a pasta `src/app`, o Next só procura
 * `instrumentation.ts` no nível de `src/` (na raiz do repo ele é ignorado).
 *
 * Só o runtime Node.js é inicializado: no Next 16 o proxy roda em Node e o app
 * não tem rotas `runtime = "edge"`. Se alguma rota edge for criada, volte a
 * inicializar o Sentry também quando `NEXT_RUNTIME === "edge"`.
 */

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("../sentry.server.config");
  }
}

// Captura erros em React Server Components e route handlers.
// Sem isso, erros server-side não chegam no painel do Sentry.
export { captureRequestError as onRequestError } from "@sentry/nextjs";
