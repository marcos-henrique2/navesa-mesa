/**
 * Login da UI própria (doc cerebro-servidor §2.2, opção 1): senha local com hash scrypt,
 * cookie de sessão assinado (HMAC-SHA256), rate limit de login por IP.
 *
 * Atrás da interface `VerificadorSenha` para plugar o AD (LDAPS) na fatia 3 sem mexer nas rotas.
 *
 * Formato do hash (sem `$`, para não ter problema com o parser do --env-file):
 *   scrypt:<N>:<r>:<p>:<sal base64url>:<hash base64url>
 */
import { createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const SCRYPT_N = 32768;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 32;
const MAXMEM = 128 * SCRYPT_N * SCRYPT_R * 2;

function scryptAsync(senha: string, sal: Buffer, n: number, r: number, p: number, len: number): Promise<Buffer> {
  return new Promise((ok, falha) =>
    scrypt(senha, sal, len, { N: n, r, p, maxmem: Math.max(MAXMEM, 128 * n * r * 2) }, (e, k) => (e ? falha(e) : ok(k))));
}

export async function hashSenha(senha: string): Promise<string> {
  const sal = randomBytes(16);
  const k = await scryptAsync(senha, sal, SCRYPT_N, SCRYPT_R, SCRYPT_P, SCRYPT_KEYLEN);
  return `scrypt:${SCRYPT_N}:${SCRYPT_R}:${SCRYPT_P}:${sal.toString("base64url")}:${k.toString("base64url")}`;
}

/** Valida o formato do hash (no boot: hash quebrado = UI não liga, em vez de aceitar qualquer senha). */
export function hashValido(h: string): boolean {
  return /^scrypt:\d{4,7}:\d{1,2}:\d{1,2}:[A-Za-z0-9_-]{16,}:[A-Za-z0-9_-]{32,}$/.test(h);
}

export type VerificadorSenha = (senha: string) => Promise<boolean>;

export function criarVerificadorSenha(hash: string): VerificadorSenha {
  if (!hashValido(hash)) throw new Error("CEREBRO_SENHA_HASH em formato inválido (gere com gerar-senha.mjs)");
  const [, n, r, p, salB64, kB64] = hash.split(":");
  const sal = Buffer.from(salB64, "base64url");
  const esperado = Buffer.from(kB64, "base64url");
  return async (senha) => {
    if (typeof senha !== "string" || senha.length === 0 || senha.length > 512) return false;
    const k = await scryptAsync(senha, sal, Number(n), Number(r), Number(p), esperado.length);
    return timingSafeEqual(k, esperado);
  };
}

// ───── Sessão ─────

export const COOKIE_SESSAO = "cerebro_sessao";
export const SESSAO_MS = 12 * 60 * 60_000;
/** Faltando menos que isto, a sessão é renovada na próxima chamada. */
export const RENOVAR_ABAIXO_MS = 6 * 60 * 60_000;

export type Sessao = { sid: string; exp: number };

function assinar(dados: string, segredo: string): string {
  return createHmac("sha256", segredo).update(dados).digest("base64url");
}

export function emitirSessao(segredo: string, agora: number = Date.now()): { valor: string; sessao: Sessao } {
  const sessao = { sid: randomBytes(18).toString("base64url"), exp: agora + SESSAO_MS };
  const dados = `${sessao.sid}.${sessao.exp}`;
  return { valor: `${dados}.${assinar(dados, segredo)}`, sessao };
}

/**
 * Valida o cookie: assinatura em tempo constante, expiração e revogação (logout).
 * A lista de revogados é em memória: depois de um restart, um cookie de quem saiu volta a
 * valer até expirar; o navegador já apagou o cookie no logout, então o risco é só de cópia.
 */
export function validarSessao(valor: string | undefined, segredo: string, revogadas: { has(sid: string): boolean }, agora: number = Date.now()): Sessao | null {
  if (!valor) return null;
  const partes = valor.split(".");
  if (partes.length !== 3) return null;
  const [sid, expStr, mac] = partes;
  if (!/^[A-Za-z0-9_-]{24}$/.test(sid) || !/^\d{10,16}$/.test(expStr)) return null;
  const esperado = Buffer.from(assinar(`${sid}.${expStr}`, segredo));
  const recebido = Buffer.from(mac);
  if (esperado.length !== recebido.length || !timingSafeEqual(esperado, recebido)) return null;
  const exp = Number(expStr);
  if (exp <= agora || revogadas.has(sid)) return null;
  return { sid, exp };
}

// ───── Download assinado (modo embed, doc §12.6) ─────

/**
 * Dentro do iframe não há cookie: o chip do XLSX leva `?d=<sid>.<exp>.<mac>`, com
 * mac = HMAC("download|id|sid|exp"). O prefixo de domínio impede confundir com o MAC da sessão.
 * O `sid` vai junto para conferir a revogação (logout); sozinho ele não autentica nada.
 */
export function assinarDownload(id: string, sessao: Sessao, segredo: string): string {
  return `${sessao.sid}.${sessao.exp}.${assinar(`download|${id}|${sessao.sid}|${sessao.exp}`, segredo)}`;
}

/** Assinatura em tempo constante, não expirado, sid não revogado. */
export function validarDownload(id: string, d: string | null, segredo: string, revogadas: { has(sid: string): boolean }, agora: number = Date.now()): boolean {
  if (!d || d.length > 200) return false;
  const partes = d.split(".");
  if (partes.length !== 3) return false;
  const [sid, expStr, mac] = partes;
  if (!/^[A-Za-z0-9_-]{24}$/.test(sid) || !/^\d{10,16}$/.test(expStr)) return false;
  const esperado = Buffer.from(assinar(`download|${id}|${sid}|${expStr}`, segredo));
  const recebido = Buffer.from(mac);
  if (esperado.length !== recebido.length || !timingSafeEqual(esperado, recebido)) return false;
  return Number(expStr) > agora && !revogadas.has(sid);
}

export function cookieSessao(valor: string, maxAgeSeg: number): string {
  return `${COOKIE_SESSAO}=${valor}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAgeSeg}`;
}

export function lerCookie(header: string | undefined, nome: string): string | undefined {
  if (!header) return undefined;
  for (const p of header.split(";")) {
    const i = p.indexOf("=");
    if (i > 0 && p.slice(0, i).trim() === nome) return p.slice(i + 1).trim();
  }
  return undefined;
}

// ───── Rate limit de login ─────

export const LOGIN_MAX_FALHAS = 5;
export const LOGIN_JANELA_MS = 15 * 60_000;

/** 5 falhas em 15 min por IP → bloqueado por 15 min a partir da 5ª. Sucesso zera. */
export class LimitadorLogin {
  private readonly falhas = new Map<string, { n: number; inicio: number; bloqueadoAte: number }>();

  constructor(private readonly agora: () => number = Date.now) {}

  /** Segundos de bloqueio restantes (0 = pode tentar). */
  bloqueio(ip: string): number {
    const f = this.falhas.get(ip);
    if (!f) return 0;
    const t = this.agora();
    if (f.bloqueadoAte > t) return Math.ceil((f.bloqueadoAte - t) / 1000);
    if (t - f.inicio > LOGIN_JANELA_MS) this.falhas.delete(ip);
    return 0;
  }

  /**
   * Reserva uma tentativa ANTES de verificar a senha: a tentativa em voo já conta como falha,
   * então 20 logins simultâneos do mesmo IP fazem no máximo LOGIN_MAX_FALHAS verificações.
   * Devolve os segundos de bloqueio (0 = pode verificar). Sucesso depois zera via `sucesso()`.
   */
  tentar(ip: string): number {
    const espera = this.bloqueio(ip);
    if (espera > 0) return espera;
    this.falhou(ip);
    return 0;
  }

  falhou(ip: string): void {
    const t = this.agora();
    let f = this.falhas.get(ip);
    if (!f || t - f.inicio > LOGIN_JANELA_MS) f = { n: 0, inicio: t, bloqueadoAte: 0 };
    f.n++;
    if (f.n >= LOGIN_MAX_FALHAS) f.bloqueadoAte = t + LOGIN_JANELA_MS;
    this.falhas.set(ip, f);
    if (this.falhas.size > 10_000) this.falhas.clear(); // teto de memória
  }

  sucesso(ip: string): void {
    this.falhas.delete(ip);
  }
}
