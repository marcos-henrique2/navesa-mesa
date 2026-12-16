import type { Breadcrumb } from "@sentry/nextjs";

/**
 * `beforeBreadcrumb` comum ao Sentry do navegador e do servidor.
 *
 * - URLs do Supabase (`*.supabase.co`): a query string carrega filtros do
 *   PostgREST (placa, nome de cliente…) — vai embora, fica só origem + caminho.
 * - Breadcrumbs de console abaixo de `warning` (log/info/debug) são descartados:
 *   ruído e risco de vazar dado de tela.
 */
const NIVEIS_CONSOLE_MANTIDOS = new Set(["warning", "error", "fatal"]);

export function semQuerySupabase(url: string): string {
  try {
    const u = new URL(url);
    if (!u.hostname.endsWith(".supabase.co")) return url;
    return `${u.origin}${u.pathname}`;
  } catch {
    return url;
  }
}

export function filtrarBreadcrumb(b: Breadcrumb): Breadcrumb | null {
  if (b.category === "console" && !NIVEIS_CONSOLE_MANTIDOS.has(b.level ?? "log")) return null;
  const url = b.data?.url;
  if (typeof url === "string") {
    const limpa = semQuerySupabase(url);
    // No servidor (Node) o SDK já entrega `url` sem query e põe a query em
    // `http.query`/`http.fragment` — por isso, para o Supabase, remove também esses campos.
    const ehSupabase = limpa !== url || semQuerySupabase(`${url}?x`) !== `${url}?x`;
    if (ehSupabase) {
      const data: Record<string, unknown> = { ...b.data, url: limpa };
      delete data["http.query"];
      delete data["http.fragment"];
      return { ...b, data };
    }
  }
  return b;
}

/** Atributos de span que carregam a URL completa ou só a query/fragmento. */
const ATRIBUTOS_URL = ["url", "http.url", "url.full"] as const;
const ATRIBUTOS_QUERY = ["http.query", "http.fragment", "url.query", "url.fragment"] as const;

function ehUrlSupabase(url: string): boolean {
  try {
    return new URL(url).hostname.endsWith(".supabase.co");
  } catch {
    return false;
  }
}

/**
 * `beforeSendSpan` comum ao navegador e ao servidor.
 *
 * Spans `http.client` (fetch pro Supabase) levam a URL com a query do PostgREST
 * em `url`/`http.url` (navegador) ou `url.full`/`http.url`/`http.target`
 * (servidor), além de `http.query`. Para host `*.supabase.co`: URLs ficam só com origem + caminho e
 * os atributos de query/fragmento saem. Também limpa a descrição
 * (`GET https://…?…`), por garantia. Demais spans passam intactos.
 *
 * Nesta versão do SDK (10.x, spans não-streamed) o callback roda no span raiz e
 * em cada span filho da transação — não precisa de `beforeSendTransaction`.
 */
export function limparSpanSupabase<T extends { data?: Record<string, unknown>; description?: string }>(span: T): T {
  const data = span.data;
  const ehSupabase =
    !!data && ATRIBUTOS_URL.some((k) => typeof data[k] === "string" && ehUrlSupabase(data[k] as string));
  const descricao = span.description?.replace(/https?:\/\/\S+/g, (u) => semQuerySupabase(u));
  if (!ehSupabase) return descricao === span.description ? span : { ...span, description: descricao };

  const novo: Record<string, unknown> = { ...data };
  for (const k of ATRIBUTOS_URL) if (typeof novo[k] === "string") novo[k] = semQuerySupabase(novo[k] as string);
  for (const k of ATRIBUTOS_QUERY) delete novo[k];
  // Servidor (OTel): `http.target` = caminho + query, relativo.
  if (typeof novo["http.target"] === "string") novo["http.target"] = (novo["http.target"] as string).split(/[?#]/)[0];
  return descricao === undefined ? { ...span, data: novo } : { ...span, data: novo, description: descricao };
}
