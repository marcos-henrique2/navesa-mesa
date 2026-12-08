import { createClient } from "@/lib/supabase/server";
import { SEM_CACHE, emitirEntradaCerebro } from "@/lib/cerebro/sso-entrada";

/**
 * "Chat IA" em nova aba → cérebro na LAN sem segunda senha (fallback do /chat-ia embutido).
 *
 * Confere a sessão Supabase no servidor, emite um token HMAC de 60 s e uso único
 * (src/lib/cerebro/sso-token.ts) e redireciona (navegação de topo, nova aba) para
 * `${NEXT_PUBLIC_CEREBRO_LAN_URL}/entrar#t=<token>`. O cérebro confere assinatura, validade,
 * nonce e se o e-mail está em CEREBRO_SSO_EMAILS; aí cria o mesmo cookie do login por senha.
 * Checagens comuns com o POST /api/cerebro/sso-embed em src/lib/cerebro/sso-entrada.ts.
 *
 * Envs: NEXT_PUBLIC_CEREBRO_LAN_URL (pública: só a URL) e CEREBRO_SSO_SEGREDO (só servidor,
 * mesmo valor do cerebro.env). Fora da rede da Navesa o redirecionamento não abre: esperado.
 */
export const runtime = "nodejs";

export async function GET(): Promise<Response> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const r = emitirEntradaCerebro(
    user,
    { segredo: process.env.CEREBRO_SSO_SEGREDO, base: process.env.NEXT_PUBLIC_CEREBRO_LAN_URL },
    false,
  );
  if (!r.ok) return new Response(r.mensagem, { status: r.status, headers: { ...SEM_CACHE, "content-type": "text/plain; charset=utf-8" } });
  return new Response(null, { status: 303, headers: { ...SEM_CACHE, location: r.url } });
}
