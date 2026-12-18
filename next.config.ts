import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";
import bundleAnalyzer from "@next/bundle-analyzer";
import { diretivaFrameSrc } from "./src/lib/cerebro/embed";

const withBundleAnalyzer = bundleAnalyzer({
  enabled: process.env.ANALYZE === "true",
  openAnalyzer: false,
});

/**
 * Hosts externos que o app conecta legitimamente (CSP connect-src).
 * Adicionar aqui sempre que integrar com novo serviço externo.
 */
const CONNECT_HOSTS = [
  "'self'",
  // Supabase (REST + Auth + Realtime)
  "https://*.supabase.co",
  "wss://*.supabase.co",
  // AI providers do chat
  "https://api.deepseek.com",
  "https://api.groq.com",
  "https://generativelanguage.googleapis.com",
  "https://api.anthropic.com",
  // FIPE
  "https://parallelum.com.br",
  // Upstash (rate limit — quando ativado)
  "https://*.upstash.io",
  // Sentry (monitoramento de erros) — ingest dos eventos
  "https://*.sentry.io",
  "https://*.ingest.sentry.io",
  "https://*.ingest.us.sentry.io",
  "https://*.ingest.de.sentry.io",
];

/**
 * Content-Security-Policy. Endurece progressivamente conforme o app cresce.
 *
 * - `unsafe-inline` em script-src/style-src: Next.js precisa pra hidratação
 *   e Tailwind 4 pra estilos inline. Migrar pra nonce-based no futuro.
 * - `unsafe-eval` em script-src: SÓ em `next dev` (React usa eval pra reconstruir
 *   stacks de erro no navegador). Produção não precisa — nem React/Next, nem
 *   pdfjs-dist 6 (não tem mais `isEvalSupported`), nem exceljs/Sentry.
 *   Ver node_modules/next/dist/docs/app/guides/content-security-policy.md.
 * - Nonce (CSP estrita) não foi adotado: exige renderização dinâmica de toda
 *   página e o tema inicial é <script> inline em layout.tsx.
 * - `blob:` em worker-src: pdfjs-dist precisa pra rodar worker.
 * - `frame-src`: só o próprio site + o cérebro na LAN (Chat IA embutido em /chat-ia,
 *   origem de NEXT_PUBLIC_CEREBRO_LAN_URL calculada no build; sem ela, só 'self').
 * - `frame-ancestors 'none'`: previne clickjacking via iframe (o site não é emoldurado).
 * - `base-uri 'self'`: previne <base> tag injection.
 */
const EH_DEV = process.env.NODE_ENV === "development";

const CSP = [
  `default-src 'self'`,
  `script-src 'self' 'unsafe-inline'${EH_DEV ? " 'unsafe-eval'" : ""}`,
  `style-src 'self' 'unsafe-inline'`,
  `img-src 'self' data: blob:`,
  `font-src 'self' data:`,
  `connect-src ${CONNECT_HOSTS.join(" ")}`,
  `worker-src 'self' blob:`,
  diretivaFrameSrc(process.env.NEXT_PUBLIC_CEREBRO_LAN_URL),
  `frame-ancestors 'none'`,
  `base-uri 'self'`,
  `object-src 'none'`,
  `form-action 'self'`,
].join("; ");

const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: CSP },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  },
];

const nextConfig: NextConfig = {
  // Não anunciar o framework no header X-Powered-By (reconhecimento).
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: SECURITY_HEADERS,
      },
    ];
  },
};

/**
 * Sentry wraps Next config — injeta source maps em build de produção,
 * suprime warnings de tunneling, etc. Tudo opcional via env vars: sem
 * `SENTRY_DSN` configurado, é no-op puro.
 */
export default withSentryConfig(withBundleAnalyzer(nextConfig), {
  // Org/project — só preenchidos se Marcos configurar no Vercel/.env
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,

  // Suprimir prints verbosos no build, exceto em CI
  silent: !process.env.CI,

  // Não fazer telemetry do Sentry pra eles
  telemetry: false,

  // Permite tunneling de requisições do Sentry via /monitoring → evita
  // ad-blockers bloqueando o ingest. Custa um pouco mais de bandwidth Vercel.
  tunnelRoute: "/monitoring",

  // Pra builds sem auth token, pula upload de source maps — ainda funciona,
  // só os stack traces não vão ser deminificados em produção.
  widenClientFileUpload: true,
});
