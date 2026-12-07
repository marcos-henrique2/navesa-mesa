/**
 * Destino depois do login (`/login?next=...`). Puro, testável.
 *
 * Só aceita caminho do PRÓPRIO site: começa com "/" sem "//" nem "/\" (protocol-relative,
 * que o navegador trata como outro domínio) e, resolvido contra a origem, continua na
 * mesma origem (pega tab/quebra de linha que o parser de URL remove, ex.: "/\t/evil.com").
 * Qualquer outra coisa vira "/".
 *
 * Rotas `/api/*` (ex.: /api/cerebro/sso, que responde 303 para o cérebro na LAN) precisam de
 * navegação completa: o router do Next tentaria buscar como página.
 */
export type DestinoLogin = { caminho: string; navegacaoCompleta: boolean };

const RAIZ: DestinoLogin = { caminho: "/", navegacaoCompleta: false };

export function destinoPosLogin(next: string | null | undefined, origem: string): DestinoLogin {
  if (!next || !/^\/(?![/\\])/.test(next)) return RAIZ;
  let u: URL;
  try {
    u = new URL(next, origem);
  } catch {
    return RAIZ;
  }
  if (u.origin !== new URL(origem).origin) return RAIZ;
  const caminho = `${u.pathname}${u.search}${u.hash}`;
  return { caminho, navegacaoCompleta: u.pathname === "/api" || u.pathname.startsWith("/api/") };
}
