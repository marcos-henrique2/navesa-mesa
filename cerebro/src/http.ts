/**
 * Servidor HTTP do cérebro (doc §3): node:http puro, sem framework.
 *
 *   GET  /health      liveness sem auth (Docker HEALTHCHECK): { ok: true }
 *   GET  /v1/health   com Bearer: { ok, claudeLogado, versaoCli, cache, fila }
 *   POST /v1/chat     com Bearer: SSE meta → tool/delta… → done | error
 *
 * Erros ANTES do primeiro byte do stream saem como JSON `{codigo, mensagem,
 * retryAfter?}` com o status da §3.3. Por isso os headers SSE só são enviados
 * quando o executor produz o primeiro evento: até lá, `claude_nao_logado`,
 * `limite_assinatura` e `timeout` ainda viram 503/504 e o `/api/chat` pode cair
 * no fallback. Depois disso, erro vira evento `error`.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import type { Autenticador } from "@cerebro/auth";
import type { Semaforo } from "@cerebro/semaforo";
import { ErroCerebro, comoErroCerebro } from "@cerebro/erros";
import { LIMITE_CORPO_BYTES, PedidoChatSchema, type EventoAgente, type ExecutorChat } from "@cerebro/contrato";
import { PERFIS } from "@cerebro/perfis";
import { resumoErro, type Log } from "@cerebro/log";

export type DepsServidor = {
  autenticar: Autenticador;
  semaforo: Semaforo;
  executor: ExecutorChat;
  /** Orçamento total por request, contado da chegada (inclui corpo e fila). */
  timeoutMs: number;
  /** Teto de espera pelo encerramento do executor antes de liberar o slot (padrão 3s). */
  esperaEncerrarMs?: number;
  health: () => Promise<Record<string, unknown>>;
  log: Log;
};

const REQUEST_ID_OK = /^[A-Za-z0-9-]{8,64}$/;

export function json(res: ServerResponse, status: number, corpo: unknown, headers: Record<string, string> = {}): void {
  if (res.headersSent) return;
  const s = JSON.stringify(corpo);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(s),
    "cache-control": "no-store",
    ...headers,
  });
  res.end(s);
}

function jsonErro(res: ServerResponse, e: ErroCerebro, requestId: string): void {
  const headers: Record<string, string> = { "x-request-id": requestId };
  if (e.retryAfter != null) headers["retry-after"] = String(e.retryAfter);
  json(res, e.status, e.corpo(), headers);
}

export function lerCorpo(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const declarado = Number(req.headers["content-length"] ?? 0);
    if (declarado > LIMITE_CORPO_BYTES) {
      reject(new ErroCerebro("entrada_invalida", `Corpo maior que ${LIMITE_CORPO_BYTES} bytes.`));
      req.resume();
      return;
    }
    const partes: Buffer[] = [];
    let total = 0;
    let estourou = false;
    req.on("data", (c: Buffer) => {
      if (estourou) return;
      total += c.length;
      if (total > LIMITE_CORPO_BYTES) {
        estourou = true;
        reject(new ErroCerebro("entrada_invalida", `Corpo maior que ${LIMITE_CORPO_BYTES} bytes.`));
        return;
      }
      partes.push(c);
    });
    req.on("end", () => {
      if (!estourou) resolve(Buffer.concat(partes).toString("utf8"));
    });
    req.on("error", reject);
  });
}

export function sse(res: ServerResponse, evento: string, data: unknown): void {
  res.write(`event: ${evento}\ndata: ${JSON.stringify(data)}\n\n`);
}

export function payloadEvento(ev: EventoAgente): unknown {
  switch (ev.tipo) {
    case "tool":
      return ev.ms == null ? { nome: ev.nome, fase: ev.fase } : { nome: ev.nome, fase: ev.fase, ms: ev.ms };
    case "delta":
      return { texto: ev.texto };
    case "arquivo":
      return ev.arquivo;
    case "done":
      return { turns: ev.turns, duracaoMs: ev.duracaoMs, ...(ev.usage ? { usage: ev.usage } : {}) };
  }
}

/** Próximo item do iterador ou rejeição assim que `signal` abortar (não espera o executor). */
export function proximo<T>(it: AsyncIterator<T>, signal: AbortSignal): Promise<IteratorResult<T>> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    it.next().then(
      (r) => { signal.removeEventListener("abort", onAbort); resolve(r); },
      (e) => { signal.removeEventListener("abort", onAbort); reject(e); },
    );
  });
}

/** Teto para o executor encerrar (matar o CLI) antes de o slot do semáforo ser liberado. */
export const ESPERA_ENCERRAR_MS = 3_000;

/** Aguarda `it.return()` por no máximo `tetoMs` (nunca rejeita). */
export async function encerrarIterador(it: AsyncIterator<unknown> | null, tetoMs: number): Promise<void> {
  if (!it?.return) return;
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    Promise.resolve().then(() => it.return?.()).catch(() => {}),
    new Promise<void>((r) => { timer = setTimeout(r, tetoMs); }),
  ]);
  clearTimeout(timer);
}

async function tratarChat(req: IncomingMessage, res: ServerResponse, deps: DepsServidor, requestId: string, perfil: NonNullable<ReturnType<Autenticador>>) {
  const inicio = Date.now();
  if (!PERFIS[perfil].chatHabilitado) {
    throw new ErroCerebro("perfil_sem_chat", "Este token não tem acesso ao chat nesta versão.");
  }

  // O orçamento de tempo começa na CHEGADA do request: leitura do corpo e espera
  // na fila contam. Assim o /api/chat (modo auto) sabe quando o cérebro desiste.
  const ac = new AbortController();
  const timer = setTimeout(
    () => ac.abort(new ErroCerebro("timeout", `Sem resposta completa em ${Math.round(deps.timeoutMs / 1000)}s.`)),
    deps.timeoutMs,
  );
  const onClose = () => {
    if (!res.writableFinished) ac.abort(new ErroCerebro("timeout", "Cliente desconectou."));
  };
  res.on("close", onClose);

  let liberar: (() => void) | null = null;
  let iniciado = false;
  let it: AsyncIterator<EventoAgente> | null = null;
  try {
    const bruto = await lerCorpo(req);
    let corpo: unknown;
    try {
      corpo = JSON.parse(bruto);
    } catch {
      throw new ErroCerebro("entrada_invalida", "Corpo não é JSON válido.");
    }
    const parsed = PedidoChatSchema.safeParse(corpo);
    if (!parsed.success) {
      const campos = parsed.error.issues.map((i) => `${i.path.join(".") || "(raiz)"}: ${i.message}`).slice(0, 5).join("; ");
      throw new ErroCerebro("entrada_invalida", `Entrada inválida: ${campos}`);
    }
    if (ac.signal.aborted) throw ac.signal.reason;

    liberar = await deps.semaforo.adquirir(ac.signal);

    const { modelo, eventos } = deps.executor({ pedido: parsed.data, perfil, requestId, signal: ac.signal });
    const iniciar = () => {
      if (iniciado) return;
      iniciado = true;
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no",
        "x-request-id": requestId,
      });
      sse(res, "meta", { requestId, modelo });
    };
    it = eventos[Symbol.asyncIterator]();
    while (true) {
      const r = await proximo(it, ac.signal);
      if (r.done) break;
      iniciar();
      sse(res, r.value.tipo, payloadEvento(r.value));
    }
    iniciar();
    deps.log.info("chat ok", { requestId, perfil, modelo, ms: Date.now() - inicio });
  } catch (err) {
    const e = err instanceof ErroCerebro ? err : comoErroCerebro(ac.signal.aborted ? ac.signal.reason : err);
    deps.log.erro("chat falhou", { requestId, perfil, codigo: e.codigo, iniciado, ms: Date.now() - inicio, erro: resumoErro(err) });
    if (!iniciado) jsonErro(res, e, requestId);
    else if (!res.writableEnded) sse(res, "error", { codigo: e.codigo, mensagem: e.message, retryable: e.retryable });
  } finally {
    clearTimeout(timer);
    if (!ac.signal.aborted) ac.abort(new ErroCerebro("timeout", "Requisição encerrada."));
    res.off("close", onClose);
    if (iniciado && !res.writableEnded) res.end();
    // O slot só volta para a fila depois que o executor encerrou (CLI morto) ou
    // depois do teto: evita ter MAX_CONC+1 CLIs vivos ao mesmo tempo.
    await encerrarIterador(it, deps.esperaEncerrarMs ?? ESPERA_ENCERRAR_MS);
    liberar?.();
  }
}

/**
 * Rotas extras (UI própria, fatia 1b) tratadas antes das /v1. Devolve `true` quando a rota
 * era dela (já respondeu). Erros que escapam viram JSON pelo tratamento padrão.
 */
export type RotasExtras = (req: IncomingMessage, res: ServerResponse, url: URL, requestId: string) => Promise<boolean>;

export type Handler = (req: IncomingMessage, res: ServerResponse) => void;

/** Handler puro (serve para `http` e `https`). */
export function criarHandler(deps: DepsServidor, extras?: RotasExtras): Handler {
  return (req, res) => {
    const recebido = req.headers["x-request-id"];
    const requestId = typeof recebido === "string" && REQUEST_ID_OK.test(recebido) ? recebido : randomUUID();
    const url = new URL(req.url ?? "/", "http://cerebro");

    void (async () => {
      try {
        if (req.method === "GET" && url.pathname === "/health") {
          json(res, 200, { ok: true });
          return;
        }
        if (extras && !url.pathname.startsWith("/v1/") && (await extras(req, res, url, requestId))) return;
        const rotaChat = url.pathname === "/v1/chat";
        const rotaHealth = url.pathname === "/v1/health";
        if (!(rotaChat && req.method === "POST") && !(rotaHealth && req.method === "GET")) {
          throw new ErroCerebro("nao_encontrado", "Rota não encontrada.");
        }
        const perfil = deps.autenticar(req.headers.authorization);
        if (!perfil) {
          deps.log.erro("token inválido", { requestId, rota: url.pathname });
          throw new ErroCerebro("token_invalido", "Token ausente ou inválido.");
        }
        if (rotaHealth) {
          json(res, 200, { ...(await deps.health()), fila: deps.semaforo.estado() }, { "x-request-id": requestId });
          return;
        }
        await tratarChat(req, res, deps, requestId, perfil);
      } catch (err) {
        const e = comoErroCerebro(err);
        if (e.codigo === "erro_interno") deps.log.erro("erro interno", { requestId, erro: resumoErro(err) });
        jsonErro(res, e, requestId);
      }
    })();
  };
}

export function criarServidor(deps: DepsServidor, extras?: RotasExtras): Server {
  return createServer(criarHandler(deps, extras));
}
