import { createClient } from "@/lib/supabase/server";
import { criarTokenSso, SSO_SEGREDO_MIN_CHARS, urlEntradaCerebro } from "@/lib/cerebro/sso-token";

/**
 * "Chat IA" do menu → cérebro na LAN sem segunda senha.
 *
 * Confere a sessão Supabase no servidor, emite um token HMAC de 60 s e uso único
 * (src/lib/cerebro/sso-token.ts) e redireciona (navegação de topo, nova aba) para
 * `${NEXT_PUBLIC_CEREBRO_LAN_URL}/entrar#t=<token>`. O cérebro confere assinatura, validade,
 * nonce e se o e-mail está em CEREBRO_SSO_EMAILS; aí cria o mesmo cookie do login por senha.
 *
 * Envs: NEXT_PUBLIC_CEREBRO_LAN_URL (pública: só a URL) e CEREBRO_SSO_SEGREDO (só servidor,
 * mesmo valor do cerebro.env). Fora da rede da Navesa o redirecionamento não abre: esperado.
 */
export const runtime = "nodejs";

const SEM_CACHE = { "cache-control": "no-store", "referrer-policy": "no-referrer" };

function texto(status: number, msg: string): Response {
  return new Response(msg, { status, headers: { ...SEM_CACHE, "content-type": "text/plain; charset=utf-8" } });
}

export async function GET(): Promise<Response> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return texto(401, "Faça login no Navesa Mesa para abrir o Chat IA.");
  if (!user.email) return texto(403, "Seu usuário não tem e-mail cadastrado; o Chat IA precisa dele.");
  // O cérebro libera por e-mail: só e-mail confirmado (ninguém entra com um e-mail que não é dele).
  if (!user.email_confirmed_at) return texto(403, "Seu e-mail ainda não foi confirmado; peça ao administrador.");

  const segredo = process.env.CEREBRO_SSO_SEGREDO ?? "";
  const base = process.env.NEXT_PUBLIC_CEREBRO_LAN_URL ?? "";
  if (segredo.length < SSO_SEGREDO_MIN_CHARS || !base) return texto(503, "Chat IA não configurado neste ambiente.");

  const destino = urlEntradaCerebro(base, criarTokenSso({ email: user.email, segredo }));
  if (!destino) return texto(503, "Endereço do Chat IA inválido na configuração.");
  return new Response(null, { status: 303, headers: { ...SEM_CACHE, location: destino } });
}
