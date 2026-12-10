import { exigirPapel } from "@/lib/auth/papel";
import { SEM_CACHE, responderSsoEmbed } from "@/lib/cerebro/sso-entrada";

/**
 * Chat IA embutido (/chat-ia, doc cerebro-servidor §12.2): devolve `{ url }` para o iframe,
 * `${NEXT_PUBLIC_CEREBRO_LAN_URL}/entrar?embed=1#t=<token>`. Mesmas checagens do GET /api/cerebro/sso.
 * Só ADMIN (docs/arquitetura/acesso-por-perfil.md §5.2), conferido no banco por `exigirPapel`.
 * POST (não GET): não é pré-carregado por <Link prefetch>, não fica em cache, não gasta token à toa.
 */
export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  const guarda = await exigirPapel("admin");
  if (!guarda.ok) {
    const mensagem = guarda.status === 401 ? "Faça login no Navesa Mesa para abrir o Chat IA." : "Seu usuário não tem acesso ao Chat IA.";
    return new Response(JSON.stringify({ mensagem }), {
      status: guarda.status,
      headers: { ...SEM_CACHE, "content-type": "application/json; charset=utf-8" },
    });
  }
  return responderSsoEmbed({
    user: guarda.user,
    env: { segredo: process.env.CEREBRO_SSO_SEGREDO, base: process.env.NEXT_PUBLIC_CEREBRO_LAN_URL },
    secFetchSite: request.headers.get("sec-fetch-site"),
  });
}
