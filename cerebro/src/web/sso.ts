/**
 * Entrada por SSO vinda do site (item "Chat IA" do menu): o site emite um token HMAC de 60 s
 * (src/lib/cerebro/sso-token.ts) e o cérebro troca por cookie de sessão. Aqui fica o estado:
 * nonces já usados (em memória até o exp do token) e a allowlist de e-mails.
 */
import { verificarTokenSso } from "@/lib/cerebro/sso-token";

const NONCES_MAX = 10_000;

/** Nonces consumidos, guardados até expirar (depois disso o próprio exp já barra o token). */
export class NoncesSso {
  private readonly usados = new Map<string, number>();

  constructor(private readonly agora: () => number = Date.now) {}

  /** true = primeira vez (consumido agora); false = reuso. */
  consumir(nonce: string, exp: number): boolean {
    const t = this.agora();
    for (const [n, e] of this.usados) if (e <= t) this.usados.delete(n);
    if (this.usados.has(nonce)) return false;
    // Teto de memória: tokens só nascem com 60 s e o endpoint tem rate limit; acima disso recusa.
    if (this.usados.size >= NONCES_MAX) return false;
    this.usados.set(nonce, exp);
    return true;
  }
}

export type ConfigSso = { segredo: string; emails: ReadonlySet<string>; nonces: NoncesSso };

export type ResultadoSso = { ok: true; email: string } | { ok: false; motivo: "token_invalido" | "token_reusado" | "email_nao_permitido" };

export function validarEntradaSso(token: unknown, cfg: ConfigSso, agora: number): ResultadoSso {
  const t = verificarTokenSso(token, cfg.segredo, agora);
  if (!t) return { ok: false, motivo: "token_invalido" };
  // Allowlist antes de consumir: e-mail fora da lista não gasta espaço de nonce.
  if (!cfg.emails.has(t.email)) return { ok: false, motivo: "email_nao_permitido" };
  if (!cfg.nonces.consumir(t.nonce, t.exp)) return { ok: false, motivo: "token_reusado" };
  return { ok: true, email: t.email };
}
