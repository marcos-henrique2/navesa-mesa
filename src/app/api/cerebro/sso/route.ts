import { exigirPapel } from "@/lib/auth/papel";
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
 * Só ADMIN (docs/arquitetura/acesso-por-perfil.md §5.2): o `cerebro_leitor` vê todas as lojas.
 * `exigirPapel` confere o papel no banco antes de emitir qualquer token.
 *
 * Envs: NEXT_PUBLIC_CEREBRO_LAN_URL (pública: só a URL) e CEREBRO_SSO_SEGREDO (só servidor,
 * mesmo valor do cerebro.env). Fora da rede da Navesa o redirecionamento não abre: esperado.
 */
export const runtime = "nodejs";

export async function GET(): Promise<Response> {
  const texto = { ...SEM_CACHE, "content-type": "text/plain; charset=utf-8" };
  const guarda = await exigirPapel("admin");
  if (!guarda.ok) {
    const mensagem = guarda.status === 401 ? "Faça login no Navesa Mesa para abrir o Chat IA." : "Seu usuário não tem acesso ao Chat IA.";
    return new Response(mensagem, { status: guarda.status, headers: texto });
  }
  const r = emitirEntradaCerebro(
    guarda.user,
    { segredo: process.env.CEREBRO_SSO_SEGREDO, base: process.env.NEXT_PUBLIC_CEREBRO_LAN_URL },
    false,
  );
  if (!r.ok) return new Response(r.mensagem, { status: r.status, headers: texto });
  return new Response(null, { status: 303, headers: { ...SEM_CACHE, location: r.url } });
}
