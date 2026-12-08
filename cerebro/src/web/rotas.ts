/**
 * Rotas da UI própria (doc cerebro-servidor §2.1–2.4): estáticos, login, conversas, chat com
 * streaming SSE, download de arquivos e status. Plugadas no handler HTTP(S) como `RotasExtras`.
 *
 * Segurança (§2.2):
 *   - cookie de sessão HttpOnly + Secure + SameSite=Strict, 12 h, renovado na metade;
 *   - login: 5 tentativas (a em voo já conta) em 15 min por IP → bloqueado 15 min (429);
 *   - SSO do site: POST /api/sso troca token HMAC de 60 s, uso único, e-mail na allowlist;
 *   - Host conferido contra `hostsPermitidos` (DNS rebinding);
 *   - toda /api/* exige sessão (401); todo POST/PATCH/DELETE exige Origin = o próprio host (403);
 *   - CSP `default-src 'self'` (sem inline), `frame-ancestors` só com as origens do site
 *     (CEREBRO_EMBED_ORIGENS, doc §12.3; sem X-Frame-Options), nosniff, no-referrer;
 *   - modo embed (Chat IA dentro do site, §12.2): sessão no corpo do SSO, guardada só em memória
 *     pela UI e enviada no header `X-Cerebro-Sessao` (nunca Set-Cookie); download por URL assinada;
 *   - nenhum caminho de arquivo vem do cliente: ids validados por regex.
 */
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { MAX_MENSAGENS, type EventoAgente, type ExecutorChat, type InfoArquivo, type PedidoChat } from "@cerebro/contrato";
import type { RotasExtras } from "@cerebro/http";
import { encerrarIterador, json, lerCorpo, payloadEvento, proximo, sse } from "@cerebro/http";
import type { Semaforo } from "@cerebro/semaforo";
import { ErroCerebro, comoErroCerebro } from "@cerebro/erros";
import { resumoErro, type Log } from "@cerebro/log";
import {
  COOKIE_SESSAO,
  LimitadorLogin,
  RENOVAR_ABAIXO_MS,
  SESSAO_MS,
  assinarDownload,
  cookieSessao,
  emitirSessao,
  lerCookie,
  validarDownload,
  validarSessao,
  type Sessao,
  type VerificadorSenha,
} from "@cerebro/web/auth-web";
import { TITULO_MAX, idValido, type RepoConversas, type MensagemConversa, type Modo } from "@cerebro/web/conversas";
import { TIPOS_MIME, contentDisposition, type RepoArquivos } from "@cerebro/web/arquivos";
import type { RepoUso } from "@cerebro/web/uso";
import { validarEntradaSso, type ConfigSso } from "@cerebro/web/sso";

/** CSP da UI. `frame-ancestors` = origens do site que podem emoldurar; lista vazia = 'none'. */
export function montarCsp(embedOrigens: readonly string[] = []): string {
  const ancestrais = embedOrigens.length ? embedOrigens.join(" ") : "'none'";
  return "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; " +
    `connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors ${ancestrais}; form-action 'self'`;
}

/** CSP sem nenhuma origem de embed (servidor sem CEREBRO_EMBED_ORIGENS). */
export const CSP = montarCsp();

/**
 * Sem X-Frame-Options de propósito (doc §12.3): `frame-ancestors` assume; `DENY` junto quebraria
 * o embed em navegador antigo de forma silenciosa.
 */
export function cabecalhosSeguranca(embedOrigens: readonly string[] = []): Record<string, string> {
  return {
    "content-security-policy": montarCsp(embedOrigens),
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "cross-origin-opener-policy": "same-origin",
    "cross-origin-resource-policy": "same-origin",
    "permissions-policy": "camera=(), microphone=(), geolocation=()",
  };
}

/** Header da sessão em memória do modo embed (doc §12.2). */
export const HEADER_SESSAO = "x-cerebro-sessao";
/** Marcador no index.html trocado pelas origens do site (`<meta name="cerebro-site-origem">`). */
export const MARCADOR_ORIGENS = "__CEREBRO_SITE_ORIGENS__";

/** Intervalo do comentário SSE que mantém a conexão viva (doc §2.4). */
export const PING_MS = 15_000;
/** Mensagens anteriores mandadas ao modelo (o resto fica só no histórico); +1 da pergunta atual = MAX_MENSAGENS. */
export const HISTORICO_MAX_MSGS = MAX_MENSAGENS - 1;
const RESPOSTA_ANTIGA_MAX_CHARS = 4_000;

export type EstadoClaude = { semLogin: boolean; cotaAte: number | null; ultimoErro: string | null };

export type DepsWeb = {
  verificarSenha: VerificadorSenha;
  segredoSessao: string;
  limitador: LimitadorLogin;
  conversas: RepoConversas;
  arquivos: RepoArquivos;
  uso: RepoUso;
  executor: ExecutorChat;
  semaforo: Semaforo;
  timeouts: Record<Modo, number>;
  maxPerguntasDia: number;
  /** Saúde geral (versões, cache, sync); a rota acrescenta estado do Claude, uso e fila. */
  status: () => Promise<Record<string, unknown>>;
  uiDir: string;
  https: boolean;
  log: Log;
  agora?: () => number;
  pingMs?: number;
  /**
   * Valores aceitos no cabeçalho Host (ex.: "172.16.0.92:8787"). Vazio/ausente = não confere
   * (desenvolvimento). Fecha DNS rebinding: um nome externo apontado para o IP da LAN não passa.
   */
  hostsPermitidos?: readonly string[];
  /** SSO vindo do site (POST /api/sso). Ausente = rota responde 404 e só vale a senha. */
  sso?: ConfigSso & { limitador: LimitadorLogin };
  /** Origens do site que podem emoldurar a UI (CEREBRO_EMBED_ORIGENS). Vazio = nenhuma. */
  embedOrigens?: readonly string[];
};

type Ctx = { req: IncomingMessage; res: ServerResponse; requestId: string };

/** Sessão + de onde veio: `porHeader` = modo embed (sem cookie, sem renovação, download assinado). */
type SessaoReq = Sessao & { porHeader: boolean };

const TIPO_ESTATICO: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".map": "application/json; charset=utf-8",
};

const CorpoLogin = z.object({ senha: z.string().min(1).max(512) }).strict();
const CorpoSso = z.object({ token: z.string().min(1).max(2_048), embed: z.boolean().optional() }).strict();
const CorpoConversa = z.object({ titulo: z.string().max(TITULO_MAX).optional() }).strict();
const CorpoRenomear = z.object({ titulo: z.string().trim().min(1).max(TITULO_MAX) }).strict();
const CorpoMensagem = z.object({
  texto: z.string().trim().min(1).max(16_000),
  modo: z.enum(["rapido", "avancado"]).default("rapido"),
}).strict();

async function corpoJson<T>(req: IncomingMessage, schema: z.ZodType<T>): Promise<T> {
  const bruto = await lerCorpo(req);
  let v: unknown;
  try {
    v = bruto ? JSON.parse(bruto) : {};
  } catch {
    throw new ErroCerebro("entrada_invalida", "Corpo não é JSON válido.");
  }
  const p = schema.safeParse(v);
  if (!p.success) throw new ErroCerebro("entrada_invalida", "Entrada inválida.");
  return p.data;
}

/** Histórico enviado ao modelo: sem respostas que falharam, últimas N mensagens, antigas encurtadas. */
export function historicoParaPrompt(msgs: MensagemConversa[]): PedidoChat["messages"] {
  const validas = msgs.filter((m) => !m.erro && m.texto.trim());
  const ultimas = validas.slice(-HISTORICO_MAX_MSGS);
  return ultimas.map((m, i) => {
    const antiga = i < ultimas.length - 6;
    const texto = antiga && m.role === "assistant" && m.texto.length > RESPOSTA_ANTIGA_MAX_CHARS
      ? `${m.texto.slice(0, RESPOSTA_ANTIGA_MAX_CHARS)}\n[…resposta antiga encurtada]`
      : m.texto;
    return { role: m.role, content: texto };
  });
}

export function criarRotasWeb(deps: DepsWeb): { rotas: RotasExtras; estado: EstadoClaude } {
  const agora = deps.agora ?? Date.now;
  /** sid → exp. Podada a cada revogação: sessão vencida já cai pelo exp, não precisa ficar aqui. */
  const revogadas = new Map<string, number>();
  const estado: EstadoClaude = { semLogin: false, cotaAte: null, ultimoErro: null };
  const cacheEstatico = new Map<string, Buffer>();
  const hosts = new Set((deps.hostsPermitidos ?? []).map((h) => h.toLowerCase()));
  const embedOrigens = deps.embedOrigens ?? [];
  const CABECALHOS = cabecalhosSeguranca(embedOrigens);
  const metaOrigens = embedOrigens.join(" ").replace(/[^A-Za-z0-9.:/ -]/g, "");

  function enviar(res: ServerResponse, status: number, corpo: unknown, headers: Record<string, string> = {}): void {
    json(res, status, corpo, { ...CABECALHOS, ...headers });
  }

  const erroJson = (res: ServerResponse, status: number, codigo: string, mensagem: string, headers: Record<string, string> = {}) =>
    enviar(res, status, { codigo, mensagem }, headers);

  function revogar(s: Sessao): void {
    const t = agora();
    for (const [sid, exp] of revogadas) if (exp <= t) revogadas.delete(sid);
    revogadas.set(s.sid, s.exp);
  }

  function hostOk(req: IncomingMessage): boolean {
    if (!hosts.size) return true;
    const h = req.headers.host;
    return !!h && hosts.has(h.toLowerCase());
  }

  /** Embed: a sessão volta no corpo (a UI guarda em memória) e NÃO há Set-Cookie (doc §12.2). */
  function novaSessao(res: ServerResponse, embed = false): void {
    const s = emitirSessao(deps.segredoSessao, agora());
    if (embed) return enviar(res, 200, { ok: true, sessao: s.valor }, { "cache-control": "no-store" });
    enviar(res, 200, { ok: true }, { "set-cookie": cookieSessao(s.valor, Math.floor(SESSAO_MS / 1000)) });
  }

  function bloqueado(res: ServerResponse, espera: number): void {
    erroJson(res, 429, "login_bloqueado", `Muitas tentativas. Tente de novo em ${Math.ceil(espera / 60)} min.`, { "retry-after": String(espera) });
  }

  function origemOk(req: IncomingMessage): boolean {
    const origin = req.headers.origin;
    const host = req.headers.host;
    if (!origin || !host) return false;
    if (origin !== `${deps.https ? "https" : "http"}://${host}`) return false;
    const site = req.headers["sec-fetch-site"];
    return !site || site === "same-origin";
  }

  /** Header do modo embed tem precedência: quem o manda não depende do cookie. */
  function sessaoDe(req: IncomingMessage): SessaoReq | null {
    const h = req.headers[HEADER_SESSAO];
    if (typeof h === "string" && h) {
      const s = validarSessao(h, deps.segredoSessao, revogadas, agora());
      return s ? { ...s, porHeader: true } : null;
    }
    const s = validarSessao(lerCookie(req.headers.cookie, COOKIE_SESSAO), deps.segredoSessao, revogadas, agora());
    return s ? { ...s, porHeader: false } : null;
  }

  /** Renova o cookie quando passou da metade da validade. Sessão por header não renova (12 h fixas). */
  function renovarSePreciso(s: SessaoReq): Record<string, string> {
    if (s.porHeader || s.exp - agora() > RENOVAR_ABAIXO_MS) return {};
    revogar(s);
    const nova = emitirSessao(deps.segredoSessao, agora());
    return { "set-cookie": cookieSessao(nova.valor, Math.floor(SESSAO_MS / 1000)) };
  }

  async function estatico(res: ServerResponse, rel: string): Promise<void> {
    let buf = cacheEstatico.get(rel);
    if (!buf) {
      try {
        buf = await readFile(join(deps.uiDir, rel));
      } catch {
        erroJson(res, 404, "nao_encontrado", "Arquivo não encontrado.");
        return;
      }
      // Origens do site para o postMessage do modo embed: vão numa <meta>, sem script inline (CSP).
      if (rel === "index.html") buf = Buffer.from(buf.toString("utf8").replaceAll(MARCADOR_ORIGENS, metaOrigens));
      cacheEstatico.set(rel, buf);
    }
    res.writeHead(200, {
      ...CABECALHOS,
      "content-type": TIPO_ESTATICO[extname(rel)] ?? "application/octet-stream",
      "content-length": buf.length,
      "cache-control": "no-cache",
    });
    res.end(buf);
  }

  async function login({ req, res }: Ctx): Promise<void> {
    if (!origemOk(req)) return erroJson(res, 403, "origem_invalida", "Origem da requisição não permitida.");
    const ip = req.socket.remoteAddress ?? "?";
    // A tentativa conta ANTES do scrypt: logins concorrentes não furam o limite de 5.
    const espera = deps.limitador.tentar(ip);
    if (espera > 0) return bloqueado(res, espera);
    const { senha } = await corpoJson(req, CorpoLogin);
    if (!(await deps.verificarSenha(senha))) {
      deps.log.erro("login falhou", { ip });
      const agoraBloq = deps.limitador.bloqueio(ip);
      if (agoraBloq > 0) return bloqueado(res, agoraBloq);
      return erroJson(res, 401, "senha_invalida", "Senha incorreta.");
    }
    deps.limitador.sucesso(ip);
    deps.log.info("login ok", { ip });
    novaSessao(res);
  }

  /** Troca o token de 60 s emitido pelo site por cookie de sessão (mesmo cookie do login por senha). */
  async function entrarSso({ req, res }: Ctx): Promise<void> {
    const sso = deps.sso;
    if (!sso) return erroJson(res, 404, "nao_encontrado", "Entrada pelo site desligada neste servidor.");
    if (!origemOk(req)) return erroJson(res, 403, "origem_invalida", "Origem da requisição não permitida.");
    const ip = req.socket.remoteAddress ?? "?";
    const espera = sso.limitador.tentar(ip);
    if (espera > 0) return bloqueado(res, espera);
    const { token, embed } = await corpoJson(req, CorpoSso);
    const r = validarEntradaSso(token, sso, agora());
    if (!r.ok) {
      deps.log.erro("sso recusado", { ip, motivo: r.motivo });
      const agoraBloq = sso.limitador.bloqueio(ip);
      if (agoraBloq > 0) return bloqueado(res, agoraBloq);
      return r.motivo === "email_nao_permitido"
        ? erroJson(res, 403, "sso_sem_permissao", "Seu usuário do site não tem acesso ao Chat IA. Peça liberação ou entre com a senha.")
        : erroJson(res, 401, "sso_invalido", "Link de entrada expirado ou já usado. Abra o Chat IA de novo pelo site.");
    }
    sso.limitador.sucesso(ip);
    deps.log.info("login sso ok", { ip, email: r.email, embed: !!embed });
    novaSessao(res, !!embed);
  }

  /** Embed: cada arquivo leva a URL assinada (amarrada ao sid, vale até o fim da sessão). */
  function comUrl(a: InfoArquivo, s: SessaoReq): InfoArquivo {
    return s.porHeader ? { ...a, url: `/api/arquivos/${a.id}?d=${assinarDownload(a.id, s, deps.segredoSessao)}` } : a;
  }

  async function mensagem(ctx: Ctx, id: string, s: SessaoReq): Promise<void> {
    const { req, res, requestId } = ctx;
    const corpo = await corpoJson(req, CorpoMensagem);
    const historico = await deps.conversas.mensagens(id);
    if (!historico) return erroJson(res, 404, "nao_encontrado", "Conversa não encontrada.");
    if (deps.maxPerguntasDia > 0 && (await deps.uso.hoje()).perguntas >= deps.maxPerguntasDia) {
      return erroJson(res, 429, "limite_diario", `Limite de ${deps.maxPerguntasDia} perguntas por dia atingido.`);
    }

    const modo = corpo.modo;
    const ac = new AbortController();
    const timer = setTimeout(
      () => ac.abort(new ErroCerebro("timeout", `Sem resposta completa em ${Math.round(deps.timeouts[modo] / 1000)}s.`)),
      deps.timeouts[modo],
    );
    const onClose = () => {
      if (!res.writableFinished) ac.abort(new ErroCerebro("timeout", "A aba foi fechada; pergunta cancelada."));
    };
    res.on("close", onClose);

    let liberar: (() => void) | null = null;
    try {
      liberar = await deps.semaforo.adquirir(ac.signal);
    } catch (err) {
      clearTimeout(timer);
      res.off("close", onClose);
      const e = comoErroCerebro(err);
      return erroJson(res, e.status, e.codigo, e.message, e.retryAfter != null ? { "retry-after": String(e.retryAfter) } : {});
    }

    const t0 = agora();
    await deps.conversas.acrescentar(id, { role: "user", texto: corpo.texto, em: new Date(t0).toISOString(), modo });
    await deps.uso.registrarPergunta(modo);

    res.writeHead(200, {
      ...CABECALHOS,
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
      "x-request-id": requestId,
      ...renovarSePreciso(s),
    });
    const ping = setInterval(() => {
      if (!res.writableEnded) res.write(": ping\n\n");
    }, deps.pingMs ?? PING_MS);

    let texto = "";
    const arquivos: MensagemConversa["arquivos"] = [];
    let usage: MensagemConversa["usage"];
    let erro: MensagemConversa["erro"];
    let it: AsyncIterator<EventoAgente> | null = null;
    try {
      const pedido: PedidoChat = {
        messages: [...historicoParaPrompt(historico), { role: "user", content: corpo.texto }],
        modelo: modo,
        canal: "web-lan",
      };
      const { modelo, eventos } = deps.executor({ pedido, perfil: "web-lan", requestId, signal: ac.signal });
      sse(res, "meta", { requestId, modelo, modo });
      it = eventos[Symbol.asyncIterator]();
      while (true) {
        const r = await proximo(it, ac.signal);
        if (r.done) break;
        const ev = r.value;
        if (ev.tipo === "delta") texto += ev.texto;
        if (ev.tipo === "arquivo") arquivos.push(ev.arquivo);
        if (ev.tipo === "done") usage = ev.usage;
        sse(res, ev.tipo, ev.tipo === "arquivo" ? comUrl(ev.arquivo, s) : payloadEvento(ev));
      }
      estado.semLogin = false;
      estado.cotaAte = null;
      deps.log.info("chat web ok", { requestId, conversa: id, modo, ms: agora() - t0, arquivos: arquivos.length });
    } catch (err) {
      const e = err instanceof ErroCerebro ? err : comoErroCerebro(ac.signal.aborted ? ac.signal.reason : err);
      erro = { codigo: e.codigo, mensagem: e.message };
      estado.ultimoErro = e.codigo;
      if (e.codigo === "claude_nao_logado") estado.semLogin = true;
      if (e.codigo === "limite_assinatura") estado.cotaAte = e.retryAfter != null ? agora() + e.retryAfter * 1000 : agora() + 60 * 60_000;
      deps.log.erro("chat web falhou", { requestId, conversa: id, modo, codigo: e.codigo, ms: agora() - t0, erro: resumoErro(err) });
      if (!res.writableEnded) {
        sse(res, "error", { codigo: e.codigo, mensagem: e.message, retryable: e.retryable, ...(e.retryAfter != null ? { retryAfter: e.retryAfter } : {}) });
      }
    } finally {
      clearInterval(ping);
      clearTimeout(timer);
      res.off("close", onClose);
      await encerrarIterador(it, 3_000);
      liberar();
      // Grava ANTES de fechar o stream: quando a UI recarrega lista/uso no fim, já está tudo lá.
      await deps.conversas.acrescentar(id, {
        role: "assistant",
        texto,
        em: new Date(agora()).toISOString(),
        modo,
        ...(arquivos.length ? { arquivos } : {}),
        ...(erro ? { erro } : {}),
        ...(usage ? { usage } : {}),
      }).catch((e) => deps.log.erro("falha ao gravar resposta", { conversa: id, erro: resumoErro(e) }));
      await deps.uso.registrarFim({ entrada: usage?.entrada, saida: usage?.saida, erro: !!erro })
        .catch((e) => deps.log.erro("falha ao gravar uso", { erro: resumoErro(e) }));
      if (!res.writableEnded) res.end();
    }
  }

  async function enviarArquivo(res: ServerResponse, id: string, headers: Record<string, string>): Promise<void> {
    const a = await deps.arquivos.abrir(id);
    if (!a) return erroJson(res, 404, "nao_encontrado", "Arquivo não encontrado ou expirado (guardamos 30 dias).");
    res.writeHead(200, {
      ...CABECALHOS,
      "content-type": TIPOS_MIME[a.info.formato],
      "content-length": a.conteudo.length,
      "content-disposition": contentDisposition(a.info.nome),
      "cache-control": "no-store",
      ...headers,
    });
    res.end(a.conteudo);
  }

  async function api(ctx: Ctx, url: URL): Promise<void> {
    const { req, res } = ctx;
    if (url.pathname === "/api/sso" && req.method === "POST") return entrarSso(ctx);
    // Download do modo embed: link comum no iframe (sem cookie nem header), autenticado pelo `d`.
    const dl = /^\/api\/arquivos\/([A-Za-z0-9]+)$/.exec(url.pathname);
    if (dl && req.method === "GET" && url.searchParams.has("d")) {
      if (!validarDownload(dl[1], url.searchParams.get("d"), deps.segredoSessao, revogadas, agora())) {
        return erroJson(res, 401, "nao_autenticado", "Link de download expirado. Peça o arquivo de novo no Chat IA.");
      }
      return enviarArquivo(res, dl[1], {});
    }
    const s = sessaoDe(req);
    if (!s) return erroJson(res, 401, "nao_autenticado", "Faça login para continuar.");
    const metodo = req.method ?? "GET";
    if (metodo !== "GET" && metodo !== "HEAD" && !origemOk(req)) {
      return erroJson(res, 403, "origem_invalida", "Origem da requisição não permitida.");
    }
    const renovar = () => renovarSePreciso(s);
    const p = url.pathname.split("/").filter(Boolean); // ["api", ...]

    if (p[1] === "status" && p.length === 2 && metodo === "GET") {
      const [base, uso] = await Promise.all([deps.status(), deps.uso.hoje()]);
      return enviar(res, 200, {
        ...base,
        claude: {
          ...(typeof base.claude === "object" && base.claude ? base.claude : {}),
          semLogin: estado.semLogin,
          cotaAte: estado.cotaAte && estado.cotaAte > agora() ? new Date(estado.cotaAte).toISOString() : null,
        },
        uso,
        limitePerguntasDia: deps.maxPerguntasDia || null,
        fila: deps.semaforo.estado(),
      }, renovar());
    }

    if (p[1] === "conversas") {
      if (p.length === 2) {
        if (metodo === "GET") return enviar(res, 200, { conversas: await deps.conversas.listar() }, renovar());
        if (metodo === "POST") {
          const c = await corpoJson(req, CorpoConversa);
          return enviar(res, 201, { conversa: await deps.conversas.criar(c.titulo) }, renovar());
        }
      }
      const id = p[2] ?? "";
      if (!idValido(id)) return erroJson(res, 404, "nao_encontrado", "Conversa não encontrada.");
      if (p.length === 3) {
        if (metodo === "GET") {
          const [resumo, mensagens] = await Promise.all([deps.conversas.obterResumo(id), deps.conversas.mensagens(id)]);
          if (!resumo || !mensagens) return erroJson(res, 404, "nao_encontrado", "Conversa não encontrada.");
          const comLinks = s.porHeader
            ? mensagens.map((m) => (m.arquivos?.length ? { ...m, arquivos: m.arquivos.map((a) => comUrl(a, s)) } : m))
            : mensagens;
          return enviar(res, 200, { conversa: resumo, mensagens: comLinks }, renovar());
        }
        if (metodo === "PATCH") {
          const c = await corpoJson(req, CorpoRenomear);
          return (await deps.conversas.renomear(id, c.titulo))
            ? enviar(res, 200, { ok: true }, renovar())
            : erroJson(res, 404, "nao_encontrado", "Conversa não encontrada.");
        }
        if (metodo === "DELETE") {
          return (await deps.conversas.apagar(id))
            ? enviar(res, 200, { ok: true }, renovar())
            : erroJson(res, 404, "nao_encontrado", "Conversa não encontrada.");
        }
      }
      if (p.length === 4 && p[3] === "mensagens" && metodo === "POST") return mensagem(ctx, id, s);
    }

    if (p[1] === "arquivos" && p.length === 3 && metodo === "GET") return enviarArquivo(res, p[2], renovar());

    return erroJson(res, 404, "nao_encontrado", "Rota não encontrada.");
  }

  const rotas: RotasExtras = async (req, res, url, requestId) => {
    const metodo = req.method ?? "GET";
    const ctx: Ctx = { req, res, requestId };
    try {
      if (!hostOk(req)) {
        erroJson(res, 421, "host_invalido", "Endereço não reconhecido por este servidor.");
        return true;
      }
      if (metodo === "GET" && (url.pathname === "/" || url.pathname === "/index.html" || url.pathname === "/entrar")) {
        await estatico(res, "index.html");
        return true;
      }
      if (metodo === "GET" && /^\/assets\/[A-Za-z0-9._-]+$/.test(url.pathname) && !url.pathname.includes("..")) {
        await estatico(res, url.pathname.slice(1));
        return true;
      }
      if (url.pathname === "/auth/login" && metodo === "POST") {
        await login(ctx);
        return true;
      }
      if (url.pathname === "/auth/logout" && metodo === "POST") {
        if (!origemOk(req)) {
          erroJson(res, 403, "origem_invalida", "Origem da requisição não permitida.");
          return true;
        }
        const s = sessaoDe(req);
        if (s) revogar(s);
        // Embed: revoga o sid do header e não manda Set-Cookie (nenhuma resposta do embed manda).
        enviar(res, 200, { ok: true }, s?.porHeader ? {} : { "set-cookie": cookieSessao("", 0) });
        return true;
      }
      if (url.pathname === "/auth/eu" && metodo === "GET") {
        const s = sessaoDe(req);
        enviar(res, 200, { logado: !!s }, s ? renovarSePreciso(s) : {});
        return true;
      }
      if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
        await api(ctx, url);
        return true;
      }
      return false;
    } catch (err) {
      const e = comoErroCerebro(err);
      if (e.codigo === "erro_interno") deps.log.erro("erro interno web", { requestId, erro: resumoErro(err) });
      if (!res.headersSent) erroJson(res, e.status, e.codigo, e.message);
      else if (!res.writableEnded) res.end();
      return true;
    }
  };

  return { rotas, estado };
}

