/**
 * Sentry — config do navegador (cliente).
 *
 * `instrumentation-client.ts` é a convenção do Next 16 (roda antes do app ficar
 * interativo). Substitui o antigo `sentry.client.config.ts`, que o Turbopack
 * não carrega.
 *
 * Captura erros JS que acontecem na UI: bugs em componentes, falhas de fetch,
 * erros não tratados em event handlers, etc.
 *
 * Graceful degradation: se SENTRY_DSN não estiver setado, Sentry vira no-op.
 * Útil em dev local — Marcos só precisa configurar DSN em produção.
 */

import * as Sentry from "@sentry/nextjs";
import { filtrarBreadcrumb, limparSpanSupabase } from "@/lib/sentry/breadcrumbs";

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

if (dsn) {
  Sentry.init({
    dsn,
    // Ambiente — Sentry agrupa erros por env (dev/prod/preview)
    environment: process.env.NEXT_PUBLIC_VERCEL_ENV ?? "development",

    // Amostragem de transações (performance tracing).
    // 10% em prod pra economizar quota — pode aumentar se quiser mais detalhe.
    tracesSampleRate: 0.1,

    // Filtra erros benignos (não são bugs nossos)
    ignoreErrors: [
      // Network errors do navegador do usuário (sem internet, CORS de extensão, etc.)
      "NetworkError",
      "Failed to fetch",
      "Load failed",
      // ResizeObserver loop — bug benigno do Chromium, não afeta usuário
      "ResizeObserver loop limit exceeded",
      "ResizeObserver loop completed with undelivered notifications",
      // Erros de extensões do navegador
      /extension\//i,
      /chrome-extension:\/\//i,
      /^chrome:\/\//i,
    ],

    // Não enviar dados sensíveis: cookies, headers de auth, etc.
    sendDefaultPii: false,

    // Sem Session Replay: app interno, poucos usuários — erro + stack +
    // breadcrumbs bastam, e evita ~39 kB gz no bundle e gravação do DOM.

    // Query string do Supabase (filtros com placa/nome) e console < warning fora.
    beforeBreadcrumb: filtrarBreadcrumb,
    // Mesma limpeza nos spans de tracing (http.client pro Supabase).
    beforeSendSpan: limparSpanSupabase,
  });
}

// Instrumenta as navegações do App Router (transações de navegação no Sentry).
export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
