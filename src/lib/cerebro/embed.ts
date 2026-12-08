/**
 * Chat IA embutido (/chat-ia, doc cerebro-servidor §12): regras puras do lado do site.
 * Sem imports: usado pelo componente (client), pelo next.config.ts (CSP) e pelos testes.
 */

export const TIPOS_MENSAGEM_CEREBRO = [
  "cerebro:carregou",
  "cerebro:pronto",
  "cerebro:erro_sso",
  "cerebro:sessao_expirada",
  "cerebro:reentrar",
] as const;
export type TipoMensagemCerebro = (typeof TIPOS_MENSAGEM_CEREBRO)[number];
export type MensagemCerebro = { tipo: TipoMensagemCerebro; mensagem?: string };

export const MENSAGEM_MAX_CHARS = 300;
/** Sem `cerebro:carregou` nesse prazo, o site mostra o painel de fallback (§12.5). */
export const ESPERA_CARREGAR_MS = 8_000;
/** Reemissão automática de token (sessão expirada) no máximo uma vez por minuto. */
export const REEMISSAO_MIN_MS = 60_000;

/**
 * Origem do cérebro a partir de NEXT_PUBLIC_CEREBRO_LAN_URL. Só https (ou http em localhost, dev),
 * sem usuário/senha. Inválida/ausente = null (nada de iframe nem frame-src).
 */
export function origemCerebro(base: string | undefined): string | null {
  if (!base) return null;
  let u: URL;
  try {
    u = new URL(base);
  } catch {
    return null;
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return null;
  if (u.username || u.password) return null;
  return u.origin;
}

/** Diretiva `frame-src` da CSP do site: `'self'` + origem do cérebro (quando configurada). */
export function diretivaFrameSrc(base: string | undefined): string {
  const o = origemCerebro(base);
  return o ? `frame-src 'self' ${o}` : `frame-src 'self'`;
}

/**
 * Valida uma mensagem recebida via postMessage (§12.8): origem exata do cérebro, vinda da
 * janela do NOSSO iframe, tipo na allowlist e `mensagem` (opcional) string curta sem controle.
 * Qualquer outra coisa = null (ignorada). Nada daqui vira HTML ou URL de navegação.
 */
export function validarMensagemCerebro(
  ev: { origin: string; source: unknown; data: unknown },
  esperado: { origem: string | null; janela: unknown },
): MensagemCerebro | null {
  if (!esperado.origem || ev.origin !== esperado.origem) return null;
  if (!esperado.janela || ev.source !== esperado.janela) return null;
  const d = ev.data;
  if (!d || typeof d !== "object") return null;
  const { tipo, mensagem } = d as Record<string, unknown>;
  if (typeof tipo !== "string" || !(TIPOS_MENSAGEM_CEREBRO as readonly string[]).includes(tipo)) return null;
  if (mensagem !== undefined && typeof mensagem !== "string") return null;
  const limpa = typeof mensagem === "string"
    ? mensagem.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, MENSAGEM_MAX_CHARS)
    : "";
  return limpa ? { tipo: tipo as TipoMensagemCerebro, mensagem: limpa } : { tipo: tipo as TipoMensagemCerebro };
}

/** A URL vinda do servidor só vai para o `src` se for da origem do cérebro. */
export function urlIframeValida(url: unknown, origem: string | null): url is string {
  if (typeof url !== "string" || !origem) return false;
  try {
    return new URL(url).origin === origem;
  } catch {
    return false;
  }
}
