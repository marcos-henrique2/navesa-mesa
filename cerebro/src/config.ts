/**
 * Configuração do cérebro lida do ambiente: cerebro/.env (Docker, env_file do compose) ou
 * C:\ProgramData\NavesaCerebro\segredos\cerebro.env (serviço Windows, `node --env-file`).
 * Nenhum segredo tem default. Nada aqui é logado.
 */
import { join } from "node:path";
import { z } from "zod";
import type { Perfil } from "@cerebro/perfis";

const PERFIS_VALIDOS = ["web", "whatsapp"] as const satisfies readonly Perfil[];

/** Tamanho mínimo de cada token do Bearer (evita token fraco por engano). */
export const TOKEN_MIN_CHARS = 32;

export type TokenPerfil = { perfil: Perfil; token: string };

/**
 * `CEREBRO_TOKENS` = lista `perfil:token` separada por vírgula.
 * Ex.: `web:<64 hex>,whatsapp:<64 hex>`. Perfil desconhecido, token curto ou
 * token repetido derrubam o boot (fail-closed).
 */
export function parseTokens(raw: string | undefined): TokenPerfil[] {
  if (!raw || !raw.trim()) throw new Error("CEREBRO_TOKENS vazio: defina ao menos web:<token>");
  const out: TokenPerfil[] = [];
  for (const parte of raw.split(",").map((s) => s.trim()).filter(Boolean)) {
    const i = parte.indexOf(":");
    if (i <= 0) throw new Error("CEREBRO_TOKENS: formato esperado perfil:token");
    const perfil = parte.slice(0, i).trim();
    const token = parte.slice(i + 1).trim();
    if (!(PERFIS_VALIDOS as readonly string[]).includes(perfil)) {
      throw new Error(`CEREBRO_TOKENS: perfil desconhecido "${perfil}"`);
    }
    if (token.length < TOKEN_MIN_CHARS) {
      throw new Error(`CEREBRO_TOKENS: token do perfil ${perfil} tem menos de ${TOKEN_MIN_CHARS} caracteres`);
    }
    if (out.some((t) => t.token === token)) throw new Error("CEREBRO_TOKENS: token repetido");
    out.push({ perfil: perfil as Perfil, token });
  }
  return out;
}

const inteiro = (def: number, min: number, max: number) =>
  z.coerce.number().int().min(min).max(max).default(def);

/** String opcional: vazia ("CHAVE=" no .env) conta como ausente. */
const opcional = () => z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined));

/** Origem de produção do site (Chat IA embutido). Previews da Vercel ficam de fora de propósito. */
export const EMBED_ORIGEM_PADRAO = "https://navesa-mesa.vercel.app";

/**
 * `CEREBRO_EMBED_ORIGENS` → lista de origens. Cada uma precisa ser exatamente uma origem https
 * (sem caminho, query, usuário ou curinga); qualquer outra coisa derruba o boot (fail-closed).
 */
export function parseEmbedOrigens(raw: string): string[] {
  const out: string[] = [];
  for (const parte of raw.split(",").map((s) => s.trim()).filter(Boolean)) {
    let u: URL;
    try {
      u = new URL(parte);
    } catch {
      throw new Error(`CEREBRO_EMBED_ORIGENS: "${parte}" não é uma URL`);
    }
    if (u.protocol !== "https:" || parte.includes("*") || u.origin !== parte) {
      throw new Error(`CEREBRO_EMBED_ORIGENS: "${parte}" deve ser só https://host[:porta], sem caminho nem curinga`);
    }
    if (!out.includes(parte)) out.push(parte);
  }
  return out;
}

/** Tamanho mínimo do segredo que assina o cookie de sessão da UI. */
export const SEGREDO_SESSAO_MIN_CHARS = 32;

const EnvSchema = z.object({
  CEREBRO_PORT: inteiro(8787, 1, 65535),
  /**
   * Loopback por padrão; a imagem Docker define 0.0.0.0 via ENV (porta publicada só no 127.0.0.1 do host).
   * No servidor Windows o cerebro.env define o IP da LAN (172.16.0.92), nunca 0.0.0.0.
   */
  CEREBRO_HOST: z.string().default("127.0.0.1"),
  /** Health HTTP local (só 127.0.0.1) quando o principal está em HTTPS: usado pelo atualizar.ps1. */
  CEREBRO_HEALTH_PORT: inteiro(8788, 1, 65535),
  CEREBRO_MAX_CONC: inteiro(2, 1, 8),
  CEREBRO_FILA_MAX: inteiro(4, 0, 32),
  CEREBRO_FILA_ESPERA_MS: inteiro(15_000, 0, 120_000),
  /** Orçamento do /v1/chat (legado, site na Vercel). */
  CEREBRO_TIMEOUT_MS: inteiro(110_000, 5_000, 300_000),
  /** Orçamento por pergunta na UI própria, por modo (doc cerebro-servidor §2.4). */
  CEREBRO_TIMEOUT_RAPIDO_MS: inteiro(120_000, 5_000, 900_000),
  CEREBRO_TIMEOUT_AVANCADO_MS: inteiro(300_000, 5_000, 900_000),
  CEREBRO_CACHE_TTL_MS: inteiro(5 * 60_000, 0, 60 * 60_000),
  /** maxTurns do modo Rápido (e do /v1/chat). */
  CEREBRO_MAX_TURNS: inteiro(12, 1, 50),
  CEREBRO_MAX_TURNS_AVANCADO: inteiro(25, 1, 60),
  CEREBRO_MODELO_RAPIDO: z.string().min(1).default("claude-haiku-5-5"),
  CEREBRO_MODELO_AVANCADO: z.string().min(1).default("claude-sonnet-5-5"),
  /** Limite opcional de perguntas por dia na UI (0 = sem limite). */
  CEREBRO_MAX_PERGUNTAS_DIA: inteiro(0, 0, 10_000),
  /**
   * Diretório vazio usado como cwd do CLI (read-only). Sem valor: `<CEREBRO_DADOS_DIR>\vazio`
   * quando há pasta de dados, senão o caminho da imagem Docker.
   */
  CEREBRO_CWD: opcional(),
  /**
   * Raiz dos dados do cérebro no servidor (C:\ProgramData\NavesaCerebro): conversas, relatórios,
   * uso diário. Sem ela a UI própria e a exportação ficam desligadas (o /v1/chat continua).
   */
  CEREBRO_DADOS_DIR: opcional(),
  /** Certificado HTTPS (PFX) e a senha dele. Sem PFX o servidor sobe em HTTP (só desenvolvimento). */
  CEREBRO_TLS_PFX: opcional(),
  CEREBRO_TLS_PFX_SENHA: opcional(),
  /** Hash scrypt da senha da UI (gerar-senha.mjs). Nunca a senha em claro. */
  CEREBRO_SENHA_HASH: opcional(),
  /** Segredo que assina o cookie de sessão (32+ caracteres aleatórios). */
  CEREBRO_SESSAO_SEGREDO: opcional(),
  /**
   * Segredo compartilhado com o site (mesmo valor no Vercel) para o SSO do menu "Chat IA".
   * Sem ele (ou sem CEREBRO_SSO_EMAILS) a entrada pelo site fica desligada e só vale a senha.
   */
  CEREBRO_SSO_SEGREDO: opcional(),
  /** E-mails (do login do site) que podem entrar pelo SSO, separados por vírgula. */
  CEREBRO_SSO_EMAILS: opcional(),
  /**
   * Valores aceitos no cabeçalho Host da UI, separados por vírgula (ex.: 172.16.0.92:8787,cerebro.navesa.local:8787).
   * Sem valor: `<CEREBRO_HOST>:<CEREBRO_PORT>` (conferência desligada se o host for 0.0.0.0/::).
   */
  CEREBRO_HOSTS_PERMITIDOS: opcional(),
  /**
   * Origens do site que podem emoldurar a UI (Chat IA embutido, doc §12.3), separadas por vírgula.
   * Só `https://host[:porta]`, sem caminho e sem curinga. Validado no boot.
   */
  CEREBRO_EMBED_ORIGENS: z.string().default(EMBED_ORIGEM_PADRAO),
  /** Executável do Claude Code. Sem valor: o binário nativo que vem com o Agent SDK (versão pinada). */
  CEREBRO_CLAUDE_BIN: opcional(),
  SUPABASE_DB_URL: z.string().min(1).optional(),
  /**
   * CA do Supabase (PEM). A imagem já define /srv/cerebro/certs/supabase-prod-ca-2021.crt.
   * Sem ela o TLS verifica contra as CAs do sistema (e falha para o Supabase: fail-closed).
   */
  SUPABASE_DB_CA_FILE: z.string().min(1).optional(),
  /** Desliga a verificação do certificado do banco. Só "1"/"true" explícito; qualquer outro valor = verificação ligada. */
  SUPABASE_DB_TLS_INSEGURO: z.string().optional().transform((v) => v === "1" || v?.toLowerCase() === "true"),
});

export type Config = Omit<z.infer<typeof EnvSchema>, "CEREBRO_CWD"> & {
  CEREBRO_CWD: string;
  /** CEREBRO_EMBED_ORIGENS já validada. */
  embedOrigens: string[];
  /** Tokens do /v1/* (Bearer). Vazio = /v1 sempre 401 (a UI própria não usa). */
  tokens: TokenPerfil[];
};

const CWD_DOCKER = "/srv/cerebro/empty";

export function carregarConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const campos = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Configuração inválida: ${campos}`);
  }
  const d = parsed.data;
  if (d.CEREBRO_SESSAO_SEGREDO && d.CEREBRO_SESSAO_SEGREDO.length < SEGREDO_SESSAO_MIN_CHARS) {
    throw new Error(`Configuração inválida: CEREBRO_SESSAO_SEGREDO tem menos de ${SEGREDO_SESSAO_MIN_CHARS} caracteres`);
  }
  if (d.CEREBRO_SSO_SEGREDO && d.CEREBRO_SSO_SEGREDO.length < SEGREDO_SESSAO_MIN_CHARS) {
    throw new Error(`Configuração inválida: CEREBRO_SSO_SEGREDO tem menos de ${SEGREDO_SESSAO_MIN_CHARS} caracteres`);
  }
  const cwd = d.CEREBRO_CWD ?? (d.CEREBRO_DADOS_DIR ? join(d.CEREBRO_DADOS_DIR, "vazio") : CWD_DOCKER);
  const tokens = env.CEREBRO_TOKENS?.trim() ? parseTokens(env.CEREBRO_TOKENS) : [];
  return { ...d, CEREBRO_CWD: cwd, tokens, embedOrigens: parseEmbedOrigens(d.CEREBRO_EMBED_ORIGENS) };
}

/** A UI própria só liga com pasta de dados, hash da senha e segredo de sessão. */
export function uiHabilitada(c: Config): boolean {
  return !!(c.CEREBRO_DADOS_DIR && c.CEREBRO_SENHA_HASH && c.CEREBRO_SESSAO_SEGREDO);
}

/** Hosts aceitos pela UI (ver CEREBRO_HOSTS_PERMITIDOS). Lista vazia = não confere. */
export function hostsPermitidos(c: Config): string[] {
  if (c.CEREBRO_HOSTS_PERMITIDOS) return c.CEREBRO_HOSTS_PERMITIDOS.split(",").map((h) => h.trim()).filter(Boolean);
  if (c.CEREBRO_HOST === "0.0.0.0" || c.CEREBRO_HOST === "::") return [];
  const h = c.CEREBRO_HOST.includes(":") ? `[${c.CEREBRO_HOST}]` : c.CEREBRO_HOST;
  const lista = [`${h}:${c.CEREBRO_PORT}`];
  if (c.CEREBRO_PORT === 443 || c.CEREBRO_PORT === 80) lista.push(h); // navegador omite a porta padrão
  if (c.CEREBRO_HOST === "127.0.0.1") lista.push(`localhost:${c.CEREBRO_PORT}`);
  return lista;
}
