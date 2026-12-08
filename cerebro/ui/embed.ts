/**
 * Modo embed (Chat IA dentro do site, doc cerebro-servidor §12): lido UMA vez no boot.
 * Avisos para o site via postMessage, sempre com targetOrigin explícito (nunca "*").
 * O cérebro não escuta mensagens do pai.
 */
export type TipoAviso = "cerebro:carregou" | "cerebro:pronto" | "cerebro:erro_sso" | "cerebro:sessao_expirada" | "cerebro:reentrar";

export const EMBED = new URLSearchParams(location.search).get("embed") === "1" && window.parent !== window;

/** Origens do site, servidas pelo cérebro numa <meta> (CEREBRO_EMBED_ORIGENS). */
function origensSite(): string[] {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="cerebro-site-origem"]');
  return (meta?.content ?? "").split(" ").filter((o) => o.startsWith("https://"));
}

/**
 * Manda para cada origem permitida: o navegador só entrega à que for de fato a do pai
 * (targetOrigin diferente = descartado em silêncio). Assim não dependemos de Referer
 * (no-referrer) nem de `ancestorOrigins` (só Chromium).
 */
export function avisarSite(tipo: TipoAviso, mensagem?: string): void {
  if (!EMBED) return;
  const dados = mensagem ? { tipo, mensagem: mensagem.slice(0, 300) } : { tipo };
  for (const origem of origensSite()) window.parent.postMessage(dados, origem);
}
