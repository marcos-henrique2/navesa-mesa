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
