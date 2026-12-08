/**
 * Chamadas à API do cérebro (mesma origem). Fora do site: cookie HttpOnly de sessão.
 * Modo embed (Chat IA dentro do site, doc §12.2): a sessão fica SÓ nesta variável de módulo
 * (nada de storage) e vai no header X-Cerebro-Sessao em toda chamada.
 */
import type { InfoArquivo } from "@cerebro/contrato";

export type Modo = "rapido" | "avancado";
export type ResumoConversa = { id: string; titulo: string; criadaEm: string; atualizadaEm: string; mensagens: number };
export type MensagemConversa = {
  role: "user" | "assistant";
  texto: string;
  em: string;
  modo?: Modo;
  arquivos?: InfoArquivo[];
  erro?: { codigo: string; mensagem: string };
};
export type Status = {
  claude?: { logado?: boolean; semLogin?: boolean; cotaAte?: string | null; versaoCli?: string | null };
  banco?: { configurado: boolean };
  cache?: { estoqueGeradoEm?: string | null } | null;
  uso?: { perguntas: number; rapido: number; avancado: number; erros: number };
  limitePerguntasDia?: number | null;
};
export type { InfoArquivo };

let sessaoEmbed: string | null = null;

export function definirSessaoEmbed(valor: string | null): void {
  sessaoEmbed = valor;
}

function cabecalhos(json: boolean): Record<string, string> {
  return {
    ...(json ? { "content-type": "application/json" } : {}),
    ...(sessaoEmbed ? { "x-cerebro-sessao": sessaoEmbed } : {}),
  };
}

export class ErroApi extends Error {
  constructor(readonly status: number, readonly codigo: string, mensagem: string) {
    super(mensagem);
  }
}

async function chamar<T>(metodo: string, caminho: string, corpo?: unknown): Promise<T> {
  const r = await fetch(caminho, {
    method: metodo,
    credentials: "same-origin",
    headers: cabecalhos(corpo !== undefined),
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  const dados = (await r.json().catch(() => ({}))) as { codigo?: string; mensagem?: string };
  if (!r.ok) throw new ErroApi(r.status, dados.codigo ?? "erro", dados.mensagem ?? "Falha na comunicação com o cérebro.");
  return dados as T;
}

export const api = {
  eu: () => chamar<{ logado: boolean }>("GET", "/auth/eu"),
  entrar: (senha: string) => chamar<{ ok: true }>("POST", "/auth/login", { senha }),
  entrarSso: (token: string, embed: boolean) =>
    chamar<{ ok: true; sessao?: string }>("POST", "/api/sso", embed ? { token, embed: true } : { token }),
  sair: () => chamar<{ ok: true }>("POST", "/auth/logout", {}),
  status: () => chamar<Status>("GET", "/api/status"),
  conversas: () => chamar<{ conversas: ResumoConversa[] }>("GET", "/api/conversas").then((r) => r.conversas),
  criar: () => chamar<{ conversa: ResumoConversa }>("POST", "/api/conversas", {}).then((r) => r.conversa),
  abrir: (id: string) => chamar<{ conversa: ResumoConversa; mensagens: MensagemConversa[] }>("GET", `/api/conversas/${id}`),
  renomear: (id: string, titulo: string) => chamar<{ ok: true }>("PATCH", `/api/conversas/${id}`, { titulo }),
  apagar: (id: string) => chamar<{ ok: true }>("DELETE", `/api/conversas/${id}`),
};

export type EventoStream =
  | { tipo: "meta"; dados: { modelo: string; modo: Modo } }
  | { tipo: "tool"; dados: { nome: string; fase: "inicio" | "fim" } }
  | { tipo: "delta"; dados: { texto: string } }
  | { tipo: "arquivo"; dados: InfoArquivo }
  | { tipo: "done"; dados: { turns: number; duracaoMs: number } }
  | { tipo: "error"; dados: { codigo: string; mensagem: string } };

/** POST da pergunta e leitura do SSE. Erro antes do stream vira ErroApi. */
export async function perguntar(id: string, texto: string, modo: Modo, aoEvento: (e: EventoStream) => void, signal: AbortSignal): Promise<void> {
  const r = await fetch(`/api/conversas/${id}/mensagens`, {
    method: "POST",
    credentials: "same-origin",
    headers: cabecalhos(true),
    body: JSON.stringify({ texto, modo }),
    signal,
  });
  if (!r.ok || !r.body) {
    const d = (await r.json().catch(() => ({}))) as { codigo?: string; mensagem?: string };
    throw new ErroApi(r.status, d.codigo ?? "erro", d.mensagem ?? "Falha ao enviar a pergunta.");
  }
  const leitor = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  while (true) {
    const { value, done } = await leitor.read();
    if (done) break;
    buf += value;
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const bloco = buf.slice(0, i);
      buf = buf.slice(i + 2);
      let evento = "";
      const dados: string[] = [];
      for (const linha of bloco.split("\n")) {
        if (linha.startsWith("event: ")) evento = linha.slice(7);
        else if (linha.startsWith("data: ")) dados.push(linha.slice(6));
      }
      if (!evento || dados.length === 0) continue; // comentário ": ping"
      aoEvento({ tipo: evento, dados: JSON.parse(dados.join("\n")) } as EventoStream);
    }
  }
}
