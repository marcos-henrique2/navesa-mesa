/**
 * Acesso por papel (docs/arquitetura/acesso-por-perfil.md §5.1). Puro, sem Next: testável.
 *
 * ALLOWLIST por papel: rota nova nasce BLOQUEADA para o vendedor até alguém liberar aqui.
 * O admin passa em tudo (comportamento de antes). Sem papel (conta sem perfil, perfil
 * inativo ou app_metadata ainda sem a chave) = sem acesso: falha fechada.
 *
 * O papel vem de `app_metadata.papel`, espelhado da tabela `perfis` pela trigger da 058.
 * Esta checagem é OTIMISTA (esconde e redireciona). A barreira de verdade é o RLS (059)
 * e, nas rotas de API que falam com serviços fora do RLS, `exigirPapel` (src/lib/auth/papel.ts).
 */

export type Papel = "admin" | "vendedor";

const PAPEIS: readonly Papel[] = ["admin", "vendedor"];

export const ROTA_SEM_ACESSO = "/sem-acesso";

/** Rotas que não exigem login (o proxy trata antes de olhar papel). */
const ROTAS_PUBLICAS = ["/login"];
const PREFIXOS_PUBLICOS = ["/api/auth/"];

/**
 * Liberadas a qualquer usuário logado, com ou sem papel: a própria página de sem acesso,
 * o túnel do Sentry (`tunnelRoute` em next.config) e internos do Next em dev.
 */
const ROTA_TUNEL_SENTRY = "/monitoring";
const PREFIXOS_INFRA = ["/_next/", "/__nextjs"];

/**
 * Vendedor: Visão geral, Estoque (+ detalhe) e Vendas (+ detalhe). Nada mais.
 * `/vendas-usados-matriz` NÃO casa com `/vendas` (regex ancorada por segmento).
 */
const ROTAS_VENDEDOR: readonly RegExp[] = [
  /^\/$/,
  /^\/veiculos(?:\/[^/]+)?\/?$/,
  /^\/vendas(?:\/[^/]+)?\/?$/,
];

/** Lê o papel de `user.app_metadata` (ou do texto devolvido por `rpc("auth_papel")`). */
export function lerPapel(valor: unknown): Papel | null {
  const bruto =
    typeof valor === "string"
      ? valor
      : valor !== null && typeof valor === "object" && "papel" in valor
        ? (valor as { papel: unknown }).papel
        : null;
  return typeof bruto === "string" && (PAPEIS as readonly string[]).includes(bruto) ? (bruto as Papel) : null;
}

export function ehRotaPublica(pathname: string): boolean {
  return ROTAS_PUBLICAS.includes(pathname) || PREFIXOS_PUBLICOS.some((p) => pathname.startsWith(p));
}

function ehInfra(pathname: string): boolean {
  if (pathname === ROTA_TUNEL_SENTRY || pathname.startsWith(`${ROTA_TUNEL_SENTRY}/`)) return true;
  return PREFIXOS_INFRA.some((p) => pathname.startsWith(p));
}

function ehApi(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}

/** O papel pode abrir esta rota? (Usado pelo proxy e pelo menu: uma fonte só.) */
export function rotaPermitida(pathname: string, papel: Papel | null): boolean {
  if (papel === "admin") return true;
  if (papel === "vendedor") return ROTAS_VENDEDOR.some((r) => r.test(pathname));
  return false;
}

export type DecisaoRota =
  | { tipo: "liberar" }
  | { tipo: "redirecionar"; destino: string }
  /** `/api/*` bloqueada: 403 JSON (redirect não serve para fetch). */
  | { tipo: "proibir" };

/** Decisão do proxy para um usuário LOGADO numa rota não pública. */
export function decidirRota(pathname: string, papel: Papel | null): DecisaoRota {
  if (ehInfra(pathname)) return { tipo: "liberar" };
  if (pathname === ROTA_SEM_ACESSO) {
    // Quem tem papel não fica preso na página de sem acesso.
    return papel ? { tipo: "redirecionar", destino: "/" } : { tipo: "liberar" };
  }
  if (rotaPermitida(pathname, papel)) return { tipo: "liberar" };
  if (ehApi(pathname)) return { tipo: "proibir" };
  if (!papel) return { tipo: "redirecionar", destino: ROTA_SEM_ACESSO };
  return { tipo: "redirecionar", destino: "/" };
}

/**
 * Pode gravar (editar, importar, apagar, disparar FIPE)? Só o admin no MVP (D5/D6: o
 * vendedor é somente leitura). Decide quais controles de edição aparecem na tela.
 */
export function podeEditar(papel: Papel | null): boolean {
  return papel === "admin";
}
