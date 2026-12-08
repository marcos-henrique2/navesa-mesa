/**
 * Entrada do cérebro: lê a config, monta pools → loader → cache, o executor do agente, as
 * rotas da UI própria e sobe o servidor em CEREBRO_HOST:CEREBRO_PORT.
 *
 *   - Com CEREBRO_TLS_PFX: HTTPS (servidor Windows, doc cerebro-servidor §2.2) + um listener HTTP
 *     só de /health em 127.0.0.1:CEREBRO_HEALTH_PORT (usado pelo atualizar.ps1).
 *   - Sem PFX: HTTP puro (Docker atrás de túnel, ou desenvolvimento).
 *   - UI própria (/, /auth, /api) só com CEREBRO_DADOS_DIR + CEREBRO_SENHA_HASH + CEREBRO_SESSAO_SEGREDO.
 */
// O negócio é em Goiânia: datas/meses das tools no mesmo calendário das telas.
process.env.TZ ||= "America/Sao_Paulo";

import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer as criarHttp, type Server } from "node:http";
import { createServer as criarHttps } from "node:https";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { carregarConfig, hostsPermitidos, uiHabilitada } from "@cerebro/config";
import { NoncesSso } from "@cerebro/web/sso";
import { parseEmailsSso } from "@/lib/cerebro/sso-token";
import { criarAutenticador } from "@cerebro/auth";
import { Semaforo } from "@cerebro/semaforo";
import { criarHandler, type RotasExtras } from "@cerebro/http";
import { criarExecutorAgente, envDoCli } from "@cerebro/agente";
import { resolverCliClaude } from "@cerebro/cli-claude";
import { CacheSnapshot } from "@cerebro/data/cache";
import { carregarSnapshot, lerAssinatura } from "@cerebro/data/loader";
import { consultaDoPool, criarPool } from "@cerebro/data/db";
import { executarConsultaSegura } from "@cerebro/data/sql-seguro";
import { relacoesPermitidas } from "@cerebro/tools/catalogo-dados";
import type { ServicosTool } from "@cerebro/tools/comum";
import { logPadrao as log, resumoErro } from "@cerebro/log";
import { LimitadorLogin, criarVerificadorSenha, hashValido } from "@cerebro/web/auth-web";
import { RepoConversas } from "@cerebro/web/conversas";
import { RepoArquivos } from "@cerebro/web/arquivos";
import { RepoUso } from "@cerebro/web/uso";
import { criarRotasWeb } from "@cerebro/web/rotas";

const LIMPEZA_ARQUIVOS_MS = 6 * 60 * 60_000;

function versaoSdk(): string | null {
  try {
    const req = createRequire(import.meta.url);
    const pkg = join(dirname(req.resolve("@anthropic-ai/claude-agent-sdk")), "package.json");
    return (JSON.parse(readFileSync(pkg, "utf8")) as { version?: string }).version ?? null;
  } catch {
    return null;
  }
}

function versaoCli(bin: string): Promise<string | null> {
  // Mesmo ambiente do agente, mas sem o token: `--version` não precisa de login.
  const env = envDoCli();
  delete env.CLAUDE_CODE_OAUTH_TOKEN;
  return new Promise((resolve) => {
    execFile(bin, ["--version"], { timeout: 15_000, env, windowsHide: true },
      (err, stdout) => resolve(err ? null : stdout.trim().split("\n")[0] || null));
  });
}

/** Heurística sem gastar cota: token de `claude setup-token` na env, ou credencial OAuth em disco. */
function claudeLogado(): boolean {
  if (process.env.CLAUDE_CODE_OAUTH_TOKEN) return true;
  const dir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
  return existsSync(join(dir, ".credentials.json"));
}

/** dist/server.js → dist/ui; `tsx src/server.ts` → ../dist/ui (rode `npm run build` antes). */
function pastaUi(): string {
  const aqui = dirname(fileURLToPath(import.meta.url));
  const candidatas = [join(aqui, "ui"), join(aqui, "..", "dist", "ui")];
  return candidatas.find((c) => existsSync(join(c, "index.html"))) ?? candidatas[0];
}

async function main() {
  const config = carregarConfig();
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) {
    // Decisão do Marcos: só o login da assinatura. A env nem é repassada ao CLI (envDoCli).
    log.erro("ANTHROPIC_API_KEY/ANTHROPIC_AUTH_TOKEN definida no ambiente: ignorada, o cérebro usa só o login da assinatura");
  }

  const dadosDir = config.CEREBRO_DADOS_DIR;
  if (dadosDir) mkdirSync(config.CEREBRO_CWD, { recursive: true });

  // A role cerebro_leitor aceita 5 conexões: 2 do loader + 2 do consulta_sql + folga.
  const opcoesPool = { url: config.SUPABASE_DB_URL ?? "", caFile: config.SUPABASE_DB_CA_FILE, tlsInseguro: config.SUPABASE_DB_TLS_INSEGURO };
  const pool = config.SUPABASE_DB_URL
    ? criarPool({ ...opcoesPool, max: 2, nomeApp: "navesa-cerebro", onErro: (e) => log.erro("pool pg: conexão ociosa caiu", { erro: resumoErro(e) }) })
    : null;
  const poolSql = config.SUPABASE_DB_URL
    ? criarPool({ ...opcoesPool, max: 2, nomeApp: "navesa-cerebro-sql", onErro: (e) => log.erro("pool sql: conexão ociosa caiu", { erro: resumoErro(e) }) })
    : null;
  if (!pool) log.erro("SUPABASE_DB_URL ausente: o chat vai responder dados_indisponiveis");
  if (config.SUPABASE_DB_TLS_INSEGURO) log.erro("SUPABASE_DB_TLS_INSEGURO ligado: TLS do banco SEM verificação de certificado");
  else if (!config.SUPABASE_DB_CA_FILE) log.erro("SUPABASE_DB_CA_FILE ausente: TLS do banco verifica só contra as CAs do sistema (Supabase vai falhar)");

  const consulta = pool ? consultaDoPool(pool) : null;
  const cache = new CacheSnapshot(
    {
      carregar: () => {
        if (!consulta) throw new Error("banco não configurado");
        return carregarSnapshot(consulta);
      },
      assinatura: () => {
        if (!consulta) throw new Error("banco não configurado");
        return lerAssinatura(consulta);
      },
    },
    {
      ttlMs: config.CEREBRO_CACHE_TTL_MS,
      idadeMaxMs: 30 * 60_000,
      onErro: (e) => log.erro("cache: checagem falhou, servindo snapshot antigo", { erro: resumoErro(e) }),
    },
  );

  const arquivos = dadosDir ? new RepoArquivos(join(dadosDir, "relatorios")) : null;
  const permitidas = relacoesPermitidas();
  const servicos: Omit<ServicosTool, "aoGerarArquivo"> = {
    ...(poolSql
      ? {
          sql: (sql, limites) => executarConsultaSegura({
            conectar: () => poolSql.connect(),
            permitidas,
            log: (msg, campos) => log.info(msg, campos),
          }, sql, limites),
        }
      : {}),
    ...(arquivos ? { salvarArquivo: (a) => arquivos.salvar(a) } : {}),
  };
  if (!arquivos) log.erro("CEREBRO_DADOS_DIR ausente: exportar_planilha e UI própria desligadas");

  const claudeBin = resolverCliClaude();
  const sdk = versaoSdk();
  let cli: string | null = null;
  void versaoCli(claudeBin ?? "claude").then((v) => {
    cli = v;
    if (!v) log.erro("não consegui rodar `claude --version`", { bin: claudeBin ?? "claude" });
  });

  const semaforo = new Semaforo(config.CEREBRO_MAX_CONC, config.CEREBRO_FILA_MAX, config.CEREBRO_FILA_ESPERA_MS);
  const executor = criarExecutorAgente({ query, obterCache: () => cache.obter(), config, log, claudeBin, servicos });

  const saude = async () => {
    const snap = cache.espiar();
    return {
      ok: true,
      claude: { logado: claudeLogado(), versaoCli: cli },
      claudeLogado: claudeLogado(),
      versaoCli: cli,
      versaoSdk: sdk,
      banco: { configurado: pool != null },
      cache: snap
        ? { snapshotId: snap.snapshotId, carregadoEm: snap.carregadoEm, estoqueGeradoEm: snap.estoqueGeradoEm }
        : null,
    };
  };

  let extras: RotasExtras | undefined;
  if (uiHabilitada(config) && dadosDir && arquivos) {
    const hash = config.CEREBRO_SENHA_HASH as string;
    if (!hashValido(hash)) throw new Error("CEREBRO_SENHA_HASH em formato inválido: gere de novo com deploy/windows/gerar-senha.mjs");
    const emailsSso = parseEmailsSso(config.CEREBRO_SSO_EMAILS);
    const sso = config.CEREBRO_SSO_SEGREDO && emailsSso.size
      ? { segredo: config.CEREBRO_SSO_SEGREDO, emails: emailsSso, nonces: new NoncesSso(), limitador: new LimitadorLogin() }
      : undefined;
    if (!sso) log.info("entrada pelo site (SSO) desligada: defina CEREBRO_SSO_SEGREDO e CEREBRO_SSO_EMAILS");
    if (!config.CEREBRO_TLS_PFX) log.erro("UI própria em HTTP sem TLS: use só em desenvolvimento (o cookie Secure não funciona fora de localhost)");
    extras = criarRotasWeb({
      verificarSenha: criarVerificadorSenha(hash),
      segredoSessao: config.CEREBRO_SESSAO_SEGREDO as string,
      limitador: new LimitadorLogin(),
      conversas: new RepoConversas(join(dadosDir, "conversas")),
      arquivos,
      uso: new RepoUso(join(dadosDir, "uso")),
      executor,
      semaforo,
      timeouts: { rapido: config.CEREBRO_TIMEOUT_RAPIDO_MS, avancado: config.CEREBRO_TIMEOUT_AVANCADO_MS },
      maxPerguntasDia: config.CEREBRO_MAX_PERGUNTAS_DIA,
      status: saude,
      uiDir: pastaUi(),
      https: !!config.CEREBRO_TLS_PFX,
      hostsPermitidos: hostsPermitidos(config),
      sso,
      embedOrigens: config.embedOrigens,
      log,
    }).rotas;
  } else {
    log.erro("UI própria desligada: defina CEREBRO_DADOS_DIR, CEREBRO_SENHA_HASH e CEREBRO_SESSAO_SEGREDO");
  }

  const handler = criarHandler({
    autenticar: criarAutenticador(config.tokens),
    semaforo,
    executor,
    timeoutMs: config.CEREBRO_TIMEOUT_MS,
    log,
    health: saude,
  }, extras);

  const tls = config.CEREBRO_TLS_PFX
    ? { pfx: readFileSync(config.CEREBRO_TLS_PFX), passphrase: config.CEREBRO_TLS_PFX_SENHA, minVersion: "TLSv1.2" as const }
    : null;
  const servidor: Server = tls ? criarHttps(tls, handler) : criarHttp(handler);
  // requestTimeout limita só o RECEBIMENTO da requisição (cabeçalhos + corpo, que aqui é pequeno);
  // a resposta SSE longa (modo Avançado até 5 min, keepalive de 15 s) não é afetada por ele.
  // Finito para um cliente lento não segurar o socket indefinidamente (slowloris).
  servidor.requestTimeout = 60_000;
  servidor.headersTimeout = 30_000;

  servidor.listen(config.CEREBRO_PORT, config.CEREBRO_HOST, () => {
    log.info("cérebro no ar", { host: config.CEREBRO_HOST, porta: config.CEREBRO_PORT, https: !!tls, ui: !!extras, sdk, cli: claudeBin ?? "sdk" });
  });

  let saudeLocal: Server | null = null;
  if (tls) {
    saudeLocal = criarHttp((req, res) => {
      const ok = req.method === "GET" && req.url === "/health";
      res.writeHead(ok ? 200 : 404, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(JSON.stringify(ok ? { ok: true } : { codigo: "nao_encontrado" }));
    });
    saudeLocal.listen(config.CEREBRO_HEALTH_PORT, "127.0.0.1");
  }

  let limpeza: NodeJS.Timeout | null = null;
  if (arquivos) {
    const limpar = () => arquivos.limpar()
      .then((n) => { if (n) log.info("relatórios antigos removidos", { n }); })
      .catch((e) => log.erro("limpeza de relatórios falhou", { erro: resumoErro(e) }));
    void limpar();
    limpeza = setInterval(limpar, LIMPEZA_ARQUIVOS_MS);
    limpeza.unref();
  }

  const encerrar = (sinal: string) => {
    log.info("encerrando", { sinal });
    servidor.close();
    saudeLocal?.close();
    if (limpeza) clearInterval(limpeza);
    void pool?.end();
    void poolSql?.end();
    setTimeout(() => process.exit(0), 5_000).unref();
  };
  process.on("SIGTERM", () => encerrar("SIGTERM"));
  process.on("SIGINT", () => encerrar("SIGINT"));
}

main().catch((err) => {
  log.erro("falha ao iniciar", { erro: resumoErro(err) });
  process.exit(1);
});
