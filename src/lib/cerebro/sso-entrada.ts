/**
 * Checagens comuns das duas entradas no cérebro pelo site (doc cerebro-servidor §12.9):
 *   - GET  /api/cerebro/sso        → 303 para o cérebro em nova aba (fallback);
 *   - POST /api/cerebro/sso-embed  → `{ url }` para o iframe do /chat-ia.
 * Puro (sem Next/Supabase): as rotas passam o usuário e as envs. Segredo só de servidor.
 */
import { criarTokenSso, SSO_SEGREDO_MIN_CHARS, urlEntradaCerebro } from "@/lib/cerebro/sso-token";

export type UsuarioSso = { email?: string | null; email_confirmed_at?: string | null } | null;
export type EnvSso = { segredo?: string; base?: string };
export type ResultadoEntrada = { ok: true; url: string } | { ok: false; status: 401 | 403 | 503; mensagem: string };

export const SEM_CACHE = { "cache-control": "no-store", "referrer-policy": "no-referrer" } as const;

export function emitirEntradaCerebro(user: UsuarioSso, env: EnvSso, embed: boolean, agora?: number): ResultadoEntrada {
  if (!user) return { ok: false, status: 401, mensagem: "Faça login no Navesa Mesa para abrir o Chat IA." };
  if (!user.email) return { ok: false, status: 403, mensagem: "Seu usuário não tem e-mail cadastrado; o Chat IA precisa dele." };
  // O cérebro libera por e-mail: só e-mail confirmado (ninguém entra com um e-mail que não é dele).
  if (!user.email_confirmed_at) return { ok: false, status: 403, mensagem: "Seu e-mail ainda não foi confirmado; peça ao administrador." };

  const segredo = env.segredo ?? "";
  const base = env.base ?? "";
  if (segredo.length < SSO_SEGREDO_MIN_CHARS || !base) return { ok: false, status: 503, mensagem: "Chat IA não configurado neste ambiente." };

  const url = urlEntradaCerebro(base, criarTokenSso({ email: user.email, segredo, agora }), embed);
  if (!url) return { ok: false, status: 503, mensagem: "Endereço do Chat IA inválido na configuração." };
  return { ok: true, url };
}

/**
 * Resposta do POST /api/cerebro/sso-embed. Pedido de outro site (Sec-Fetch-Site ≠ same-origin)
 * é recusado antes de gastar token. Token vai no corpo (nunca em URL do site), sem cache.
 */
export function responderSsoEmbed(args: { user: UsuarioSso; env: EnvSso; secFetchSite: string | null; agora?: number }): Response {
  const json = (status: number, corpo: unknown) =>
    new Response(JSON.stringify(corpo), { status, headers: { ...SEM_CACHE, "content-type": "application/json; charset=utf-8" } });
  if (args.secFetchSite && args.secFetchSite !== "same-origin") return json(403, { mensagem: "Origem da requisição não permitida." });
  const r = emitirEntradaCerebro(args.user, args.env, true, args.agora);
  return r.ok ? json(200, { url: r.url }) : json(r.status, { mensagem: r.mensagem });
}
