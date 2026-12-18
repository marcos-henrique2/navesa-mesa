import { z } from "zod";
import type { InsightsBundle } from "@/lib/analytics/insights";
import type { ChatMessage, RequestBody } from "@/lib/chat/providers";

/**
 * Validação do corpo do POST /api/chat (B1). Limites generosos para uso humano,
 * mas que barram payload gigante queimando quota dos providers / memória.
 *
 * O Chat.tsx usa `recortarHistorico` antes de enviar, então uma conversa longa
 * nunca chega aqui acima dos limites — só cliente adulterado leva 400.
 */
export const MAX_MENSAGENS_CHAT = 50;
/** Igual ao contrato do cérebro (cerebro/src/contrato.ts: 16 mil por mensagem). */
export const MAX_CHARS_MENSAGEM = 16_000;
export const MAX_CHARS_TOTAL_MENSAGENS = 200_000;
/** Corpo cru inteiro (mensagens + bundle compacto, que fica na casa de dezenas de KB). */
export const MAX_BYTES_CORPO = 512 * 1024;

const mensagemSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().max(MAX_CHARS_MENSAGEM),
});

/** NaN/Infinity viram `null` no JSON.stringify do navegador — aceitos e tratados como 0. */
function ehNumeroOuNulo(v: unknown): boolean {
  return v === null || (typeof v === "number" && Number.isFinite(v));
}

const CAMPOS_NUMERICOS_SUMARIO = ["qt", "faturamento", "margem", "margemPct", "ganhosIndiretos", "margemSemBonus"] as const;

/** Confere só o que o servidor lê do bundle (sumario) — o resto vai como JSON pro prompt. */
function ehBundle(v: unknown): v is InsightsBundle {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const sumario: unknown = Reflect.get(v, "sumario");
  if (typeof sumario !== "object" || sumario === null) return false;
  return (
    CAMPOS_NUMERICOS_SUMARIO.every((c) => ehNumeroOuNulo(Reflect.get(sumario, c))) &&
    typeof Reflect.get(sumario, "dependeDeBonus") === "boolean"
  );
}

/** `null` (era NaN/Infinity no navegador) → 0, para o prompt não quebrar em `toFixed`/formatação. */
function zerarNaoFinitos(b: InsightsBundle): InsightsBundle {
  const finito = (n: number) => (Number.isFinite(n) ? n : 0);
  const s = b.sumario;
  return {
    ...b,
    sumario: {
      ...s,
      qt: finito(s.qt),
      faturamento: finito(s.faturamento),
      margem: finito(s.margem),
      margemPct: finito(s.margemPct),
      ganhosIndiretos: finito(s.ganhosIndiretos),
      margemSemBonus: finito(s.margemSemBonus),
    },
  };
}

const dataCurta = z.string().max(32).nullable();

export const corpoChatSchema = z.object({
  messages: z
    .array(mensagemSchema)
    .min(1)
    .max(MAX_MENSAGENS_CHAT)
    .refine((ms) => ms.reduce((t, m) => t + m.content.length, 0) <= MAX_CHARS_TOTAL_MENSAGENS, {
      message: "conversa longa demais",
    })
    .refine((ms) => ms[ms.length - 1]?.role === "user" && ms[ms.length - 1].content.trim().length > 0, {
      message: "última mensagem tem que ser do usuário",
    }),
  bundle: z
    .custom<InsightsBundle>(ehBundle, { message: "bundle inválido" })
    .transform(zerarNaoFinitos)
    .nullable()
    .optional(),
  modelo: z.enum(["rapido", "avancado"]).optional(),
  periodo: z.object({ inicio: dataCurta, fim: dataCurta }).nullable().optional(),
});

/**
 * `motivo` é só para o log do servidor: caminho + código + mensagem do zod,
 * nunca o conteúdo das mensagens.
 */
export type ResultadoCorpoChat = { ok: true; body: RequestBody } | { ok: false; erro: string; motivo: string };

const ERRO_CORPO = "Requisição inválida para o chat.";

/** Lê e valida o corpo cru. Falha → mensagem genérica (o detalhe não volta pro navegador). */
export function validarCorpoChat(texto: string): ResultadoCorpoChat {
  const bytes = new TextEncoder().encode(texto).length;
  if (bytes > MAX_BYTES_CORPO) {
    return {
      ok: false,
      erro: "Conversa grande demais. Comece uma nova conversa.",
      motivo: `corpo com ${bytes} bytes (máximo ${MAX_BYTES_CORPO})`,
    };
  }
  let cru: unknown;
  try {
    cru = JSON.parse(texto);
  } catch {
    return { ok: false, erro: ERRO_CORPO, motivo: "JSON inválido" };
  }
  const r = corpoChatSchema.safeParse(cru);
  if (!r.success) {
    const motivo = r.error.issues
      .map((i) => `${i.path.join(".") || "(raiz)"}: ${i.code} — ${i.message}`)
      .join("; ");
    return { ok: false, erro: ERRO_CORPO, motivo };
  }
  return { ok: true, body: r.data };
}

/**
 * Histórico que o Chat.tsx manda: as últimas `MAX_MENSAGENS_CHAT` mensagens e,
 * se ainda passar do total de caracteres, corta as mais antigas (mantém a última).
 * Resposta do assistente acima de `MAX_CHARS_MENSAGEM` é truncada com " […]".
 * Também não começa por resposta do assistente.
 */
export function recortarHistorico(messages: ChatMessage[]): ChatMessage[] {
  let out = messages.slice(-MAX_MENSAGENS_CHAT).map((m) => ({
    role: m.role,
    // Respostas antigas do assistente podem passar do limite; as do usuário já são barradas no Chat.tsx.
    content:
      m.role === "assistant" && m.content.length > MAX_CHARS_MENSAGEM
        ? m.content.slice(0, MAX_CHARS_MENSAGEM - 20) + " […]"
        : m.content,
  }));
  const total = (ms: ChatMessage[]) => ms.reduce((t, m) => t + m.content.length, 0);
  while (out.length > 1 && total(out) > MAX_CHARS_TOTAL_MENSAGENS) out = out.slice(1);
  // Alguns providers exigem que a conversa comece pelo usuário.
  while (out.length > 1 && out[0].role === "assistant") out = out.slice(1);
  return out;
}
