import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";
import { decidirRota, ehRotaPublica } from "@/lib/auth/rotas";

/**
 * Proxy (file convention do Next 16, antigo middleware.ts).
 *
 * - Atualiza a sessão Supabase em todo request (refresh de token via cookies).
 * - Bloqueia rotas privadas quando não há usuário autenticado, redirecionando
 *   pra /login com ?next= preservando a rota original.
 * - Acesso por papel (docs/arquitetura/acesso-por-perfil.md §5.1): allowlist por papel em
 *   src/lib/auth/rotas.ts. Admin passa em tudo; vendedor só em /, /veiculos(/[chassi]) e
 *   /vendas(/[chassi]); sem papel vai para /sem-acesso. Página bloqueada → redirect;
 *   `/api/*` bloqueada → 403 JSON. Checagem otimista: a barreira de verdade é o RLS e o
 *   `exigirPapel` nas rotas de API.
 *
 * Rotas públicas (não exigem auth):
 *   - /login
 *   - /api/auth/*  (callback OAuth/magic link futuro)
 */

/** Redirect que leva junto os cookies renovados pelo `updateSession` (senão o refresh se perde). */
function redirecionar(request: NextRequest, response: NextResponse, caminho: string): NextResponse {
  const url = request.nextUrl.clone();
  url.pathname = caminho;
  url.search = "";
  const redirect = NextResponse.redirect(url);
  for (const c of response.cookies.getAll()) redirect.cookies.set(c);
  return redirect;
}

export async function proxy(request: NextRequest) {
  const { response, user, papel } = await updateSession(request);

  const { pathname, search } = request.nextUrl;

  if (ehRotaPublica(pathname)) {
    // Se já está logado e tenta abrir /login, manda pra home.
    if (user && pathname === "/login") {
      const url = request.nextUrl.clone();
      url.pathname = "/";
      url.search = "";
      return NextResponse.redirect(url);
    }
    return response;
  }

  if (!user) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    // Preserva destino original pra redirecionar de volta após login.
    // Valida que o path é relativo e não protocol-relative (// → domínio externo).
    const next = pathname + (search || "");
    const isSafeNext = next.startsWith("/") && !next.startsWith("//");
    if (isSafeNext) {
      url.searchParams.set("next", next);
    }
    return NextResponse.redirect(url);
  }

  const decisao = decidirRota(pathname, papel);
  if (decisao.tipo === "proibir") {
    const proibido = NextResponse.json({ error: "Sem permissão" }, { status: 403 });
    for (const c of response.cookies.getAll()) proibido.cookies.set(c);
    return proibido;
  }
  if (decisao.tipo === "redirecionar") return redirecionar(request, response, decisao.destino);
  return response;
}

export const config = {
  // Exclui SÓ o que nunca é página: _next/static, _next/image, o túnel do Sentry (/monitoring,
  // `tunnelRoute` em next.config.ts) e os arquivos reais de public/ (nome exato). NÃO excluir
  // por extensão: "/leads/1.json" ou "/mesa/7.png" casam com rotas dinâmicas de página e
  // pulariam a checagem de papel. Arquivo novo em public/ que precise abrir sem login entra
  // aqui (e no teste tests/acesso-por-papel.test.ts). Precisa ser literal: o Next analisa o
  // matcher no build.
  matcher: [
    "/((?!_next/static/|_next/image|monitoring(?:/|$)|favicon\\.ico$|logo-navesa\\.png$|file\\.svg$|globe\\.svg$|next\\.svg$|vercel\\.svg$|window\\.svg$).*)",
  ],
};
