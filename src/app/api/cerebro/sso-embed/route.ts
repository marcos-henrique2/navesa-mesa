import { createClient } from "@/lib/supabase/server";
import { responderSsoEmbed } from "@/lib/cerebro/sso-entrada";

/**
 * Chat IA embutido (/chat-ia, doc cerebro-servidor §12.2): devolve `{ url }` para o iframe,
 * `${NEXT_PUBLIC_CEREBRO_LAN_URL}/entrar?embed=1#t=<token>`. Mesmas checagens do GET /api/cerebro/sso.
 * POST (não GET): não é pré-carregado por <Link prefetch>, não fica em cache, não gasta token à toa.
 */
export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return responderSsoEmbed({
    user,
    env: { segredo: process.env.CEREBRO_SSO_SEGREDO, base: process.env.NEXT_PUBLIC_CEREBRO_LAN_URL },
    secFetchSite: request.headers.get("sec-fetch-site"),
  });
}
