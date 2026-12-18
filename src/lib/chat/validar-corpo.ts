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
export const MAX_CHARS_MENSAGEM = 50_000;
export const MAX_CHARS_TOTAL_MENSAGENS = 200_000;
/** Corpo cru inteiro (mensagens + bundle compacto, que fica na casa de dezenas de KB). */
export const MAX_BYTES_CORPO = 512 * 1024;

const mensagemSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().max(MAX_CHARS_MENSAGEM),
});

function ehNumero(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/** Confere só o que o servidor lê do bundle (sumario) — o resto vai como JSON pro prompt. */
function ehBundle(v: unknown): v is InsightsBundle {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const sumario: unknown = Reflect.get(v, "sumario");
  if (typeof sumario !== "object" || sumario === null) return false;
  const campos = ["qt", "faturamento", "margem", "margemPct", "ganhosIndiretos", "margemSemBonus"];
  return campos.every((c) => ehNumero(Reflect.get(sumario, c))) && typeof Reflect.get(sumario, "dependeDeBonus") === "boolean";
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
  bundle: z.custom<InsightsBundle>(ehBundle, { message: "bundle inválido" }).nullable().optional(),
  modelo: z.enum(["rapido", "avancado"]).optional(),
  periodo: z.object({ inicio: dataCurta, fim: dataCurta }).nullable().optional(),
});

export type ResultadoCorpoChat = { ok: true; body: RequestBody } | { ok: false; erro: string };

const ERRO_CORPO = "Requisição inválida para o chat.";

/** Lê e valida o corpo cru. Falha → mensagem genérica (o detalhe não volta pro navegador). */
export function validarCorpoChat(texto: string): ResultadoCorpoChat {
  if (new TextEncoder().encode(texto).length > MAX_BYTES_CORPO) {
    return { ok: false, erro: "Conversa grande demais. Comece uma nova conversa." };
  }
  let cru: unknown;
  try {
    cru = JSON.parse(texto);
  } catch {
    return { ok: false, erro: ERRO_CORPO };
  }
  const r = corpoChatSchema.safeParse(cru);
  if (!r.success) return { ok: false, erro: ERRO_CORPO };
  return { ok: true, body: r.data };
}

/**
 * Histórico que o Chat.tsx manda: as últimas `MAX_MENSAGENS_CHAT` mensagens e,
 * se ainda passar do total de caracteres, corta as mais antigas (mantém a última).
 * Também não começa por resposta do assistente.
 */
export function recortarHistorico(messages: ChatMessage[]): ChatMessage[] {
  let out = messages.slice(-MAX_MENSAGENS_CHAT).map((m) => ({ role: m.role, content: m.content }));
  const total = (ms: ChatMessage[]) => ms.reduce((t, m) => t + m.content.length, 0);
  while (out.length > 1 && total(out) > MAX_CHARS_TOTAL_MENSAGENS) out = out.slice(1);
  // Alguns providers exigem que a conversa comece pelo usuário.
  while (out.length > 1 && out[0].role === "assistant") out = out.slice(1);
  return out;
}
