/**
 * Sentry — config do servidor (Node.js runtime).
 *
 * Captura erros em rotas API, server actions, middlewares e
 * server components. Sem isso, qualquer falha no backend é silenciosa.
 */

import * as Sentry from "@sentry/nextjs";
import { filtrarBreadcrumb, limparSpanSupabase } from "./src/lib/sentry/breadcrumbs";

const dsn = process.env.SENTRY_DSN ?? process.env.NEXT_PUBLIC_SENTRY_DSN;

if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NEXT_PUBLIC_VERCEL_ENV ?? "development",
    tracesSampleRate: 0.1,
    sendDefaultPii: false,

    // Ignora erros operacionais conhecidos no servidor.
    ignoreErrors: [
      // Aborto de request (usuário fechou aba/cancelou) — não é bug
      "AbortError",
      "Request aborted",
      // Timeouts esperados em integrações externas
      /ECONNREFUSED/,
      /ETIMEDOUT/,
      /ENOTFOUND/,
    ],

    // Query string do Supabase (filtros com placa/nome) e console < warning fora.
    beforeBreadcrumb: filtrarBreadcrumb,
    // Mesma limpeza nos spans de tracing (http.client pro Supabase).
    beforeSendSpan: limparSpanSupabase,

    // Hook pra filtrar/enriquecer eventos antes de mandar pro Sentry.
    beforeSend(event) {
      // Não mandar erros que vêm de healthcheck/uptime monitors
      if (event.request?.url?.includes("/api/health")) return null;
      return event;
    },
  });
}
