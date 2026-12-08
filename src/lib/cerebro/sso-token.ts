/**
 * Token de SSO site → cérebro (doc cerebro-servidor, "Chat IA" na LAN sem segundo login).
 *
 * Módulo puro (node:crypto), usado pelos dois lados:
 *   - o site (rota /api/cerebro/sso) emite, depois de conferir a sessão Supabase;
 *   - o cérebro (POST /api/sso) verifica e troca pelo cookie de sessão da UI própria.
 *
 * Formato: `<payload base64url>.<HMAC-SHA256 base64url>`, payload = JSON {email, exp, nonce}.
 * Vale no máximo 60 s e é de uso único (o cérebro guarda o nonce até `exp`).
 * O segredo (`CEREBRO_SSO_SEGREDO`) é só de servidor: nunca NEXT_PUBLIC.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const SSO_VALIDADE_MAX_MS = 60_000;
export const SSO_SEGREDO_MIN_CHARS = 32;
const EMAIL_MAX = 254;
const TOKEN_MAX = 2_048;

export type TokenSso = { email: string; exp: number; nonce: string };

function mac(dados: string, segredo: string): string {
  return createHmac("sha256", segredo).update(dados).digest("base64url");
}

export function normalizarEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function criarTokenSso(opts: { email: string; segredo: string; agora?: number; validadeMs?: number }): string {
  if (opts.segredo.length < SSO_SEGREDO_MIN_CHARS) throw new Error("segredo de SSO curto demais");
  const email = normalizarEmail(opts.email);
  if (!email || email.length > EMAIL_MAX) throw new Error("email inválido para SSO");
  const validade = Math.min(Math.max(opts.validadeMs ?? SSO_VALIDADE_MAX_MS, 1), SSO_VALIDADE_MAX_MS);
  const payload: TokenSso = { email, exp: (opts.agora ?? Date.now()) + validade, nonce: randomBytes(18).toString("base64url") };
  const dados = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${dados}.${mac(dados, opts.segredo)}`;
}

/**
 * Confere assinatura (tempo constante), formato e validade. Não confere reuso nem allowlist:
 * isso é estado do cérebro. Devolve null para qualquer token inválido.
 */
export function verificarTokenSso(token: unknown, segredo: string, agora: number = Date.now()): TokenSso | null {
  if (typeof token !== "string" || token.length > TOKEN_MAX || segredo.length < SSO_SEGREDO_MIN_CHARS) return null;
  const partes = token.split(".");
  if (partes.length !== 2) return null;
  const [dados, assinatura] = partes;
  if (!/^[A-Za-z0-9_-]+$/.test(dados) || !/^[A-Za-z0-9_-]{43}$/.test(assinatura)) return null;
  const esperado = Buffer.from(mac(dados, segredo));
  const recebido = Buffer.from(assinatura);
  if (esperado.length !== recebido.length || !timingSafeEqual(esperado, recebido)) return null;
  let p: unknown;
  try {
    p = JSON.parse(Buffer.from(dados, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!p || typeof p !== "object") return null;
  const { email, exp, nonce } = p as Record<string, unknown>;
  if (typeof email !== "string" || !email || email.length > EMAIL_MAX) return null;
  if (typeof exp !== "number" || !Number.isFinite(exp)) return null;
  if (typeof nonce !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(nonce)) return null;
  if (exp <= agora || exp > agora + SSO_VALIDADE_MAX_MS + 5_000) return null;
  return { email: normalizarEmail(email), exp, nonce };
}

/** `CEREBRO_SSO_EMAILS` = lista separada por vírgula/ponto e vírgula/espaço; comparação sem caixa. */
export function parseEmailsSso(raw: string | undefined): Set<string> {
  return new Set((raw ?? "").split(/[,;\s]+/).map(normalizarEmail).filter(Boolean));
}

/**
 * URL de entrada no cérebro: `<origem da LAN>/entrar#t=<token>`. O token vai no FRAGMENTO
 * (não sai em log de servidor nem em Referer). Só aceita https (ou http em localhost, dev).
 * `embed` (Chat IA dentro do site, iframe): `/entrar?embed=1#t=<token>`.
 */
export function urlEntradaCerebro(base: string, token: string, embed = false): string | null {
  let u: URL;
  try {
    u = new URL(base);
  } catch {
    return null;
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return null;
  if (u.username || u.password) return null;
  return `${u.origin}/entrar${embed ? "?embed=1" : ""}#t=${encodeURIComponent(token)}`;
}
