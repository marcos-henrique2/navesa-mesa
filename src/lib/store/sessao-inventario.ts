/**
 * Decisão PURA de o que o inventário faz a cada evento de auth do Supabase
 * (`onAuthStateChange`). Fica fora do store pra ser testável sem browser.
 *
 * Por que existe: o `InventoryProvider` mora no layout raiz e envolve também o
 * /login. Antes, o `load()` rodava uma vez na montagem — no /login, sem sessão,
 * caía em "error" e, como o login navega no client (`router.replace`), o provider
 * não remontava: a primeira tela pós-login mostrava "Sessão não estabelecida".
 * Agora a carga é disparada pela sessão (INITIAL_SESSION / SIGNED_IN).
 */

import type { AuthChangeEvent } from "@supabase/supabase-js";

export type EventoAuth = AuthChangeEvent;

export type AcaoSessao = "carregar" | "sem-sessao" | "limpar" | "nada";

export function decidirAcaoSessao(
  evento: EventoAuth,
  userId: string | null,
  estado: { usuarioCarregado: string | null; loadingState: "loading" | "ready" | "error" },
): AcaoSessao {
  if (evento === "SIGNED_OUT") return "limpar";
  if (evento !== "INITIAL_SESSION" && evento !== "SIGNED_IN") return "nada";
  if (!userId) return evento === "INITIAL_SESSION" ? "sem-sessao" : "nada";
  // SIGNED_IN também dispara ao voltar o foco pra aba (sessão recuperada):
  // só recarrega se for outro usuário ou se a última carga falhou.
  if (estado.usuarioCarregado !== userId || estado.loadingState === "error") return "carregar";
  return "nada";
}

/**
 * SIGNED_OUT sem ser pelo botão "Sair" (sessão expirada/revogada): o store é limpo e
 * volta a "loading" — sem isso o DataGate ficaria no skeleton pra sempre. Manda pro
 * login preservando a rota atual. No /login não redireciona (null).
 * Pelo botão "Sair" também cai aqui; o `next` só leva de volta à tela onde estava.
 */
export function urlLoginAposSaida(pathname: string, search: string): string | null {
  if (pathname === "/login" || pathname.startsWith("/login/")) return null;
  const atual = pathname + search;
  if (!atual.startsWith("/") || atual.startsWith("//")) return "/login";
  return `/login?next=${encodeURIComponent(atual)}`;
}
