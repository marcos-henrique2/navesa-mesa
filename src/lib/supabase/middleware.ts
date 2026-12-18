import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { lerPapel, type Papel } from "@/lib/auth/rotas";

/**
 * Helper de auth pro proxy (Next 16) / middleware do Supabase.
 *
 * Cria um Supabase server client amarrado nos cookies da NextRequest, força
 * um refresh do token (via getClaims) e devolve a NextResponse com os cookies
 * atualizados sincronizados.
 *
 * `papel` vem da claim `app_metadata.papel` do JWT (espelho da tabela `perfis`, trigger da
 * 058). Vem do token validado pelo `getClaims()`: mudança de papel só chega aqui no próximo
 * refresh do access token (até 1h). Aceito porque esta checagem é otimista; a barreira de
 * verdade é o RLS (059) e o `exigirPapel` (consulta o banco) nas APIs. Sem papel válido =
 * null (o proxy trata como sem acesso).
 *
 * Padrão oficial Supabase para Next.js App Router:
 *   https://supabase.com/docs/guides/auth/server-side/nextjs
 */
export async function updateSession(request: NextRequest): Promise<{
  response: NextResponse;
  user: { id: string; email: string | null } | null;
  papel: Papel | null;
}> {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (cookiesToSet) => {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, options);
          });
        },
      },
    },
  );

  // getClaims() valida a ASSINATURA do JWT (nunca use getSession() pra autorização —
  // o cookie pode ser forjado) e, como chama getSession antes, ainda faz o refresh
  // do token e regrava os cookies (setAll acima).
  //  - Chave assimétrica (RS256/ES256, "JWT signing keys"): verifica localmente com
  //    a JWKS (em cache) — sem ida ao servidor de Auth por request.
  //  - Segredo simétrico legado (HS256): a auth-js cai em getUser() — mesmo custo de
  //    antes. Ganho automático quando o projeto migrar pras chaves assimétricas.
  // Diferença aceita: com chave assimétrica, sessão revogada/usuário apagado só
  // perde acesso quando o access token expira (o RLS segue valendo em cada consulta).
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;

  return {
    response,
    user: claims?.sub ? { id: claims.sub, email: typeof claims.email === "string" ? claims.email : null } : null,
    papel: claims?.sub ? lerPapel(claims.app_metadata) : null,
  };
}
