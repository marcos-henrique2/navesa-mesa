/**
 * Regra do alerta "sincronização NBS parada" — função pura, sem I/O, testável.
 *
 * Por que existe: o sync NBS → Supabase (scripts/sync-nbs/, a cada 2h, 24h/dia)
 * ficou 7 dias parado (26/11 → 03/12/2026) sem ninguém perceber — a senha da
 * conta da tarefa agendada mudou. O banner global (SyncAlertaBanner) usa isto.
 *
 * Regra:
 *  - Só as fontes principais contam (`veiculos`, `vendas`). `fipe` vive em erro
 *    por limite de API e as demais (`custos`, `markup_piloto`, `retencao`) não
 *    representam a atualização do dado do dia a dia — são ignoradas.
 *  - "parado" (vermelho): o último `sucesso` de QUALQUER fonte principal é mais
 *    antigo que 5h (= 2 rodadas de 2h perdidas + 1h de folga pela duração da
 *    rodada), ou a fonte rodou mas nunca teve sucesso.
 *  - "falhou" (amarelo): nada parado, mas a última rodada de alguma fonte
 *    principal terminou em `erro`.
 *  - Sem nenhum registro das fontes principais → "ok" (não alerta). Lista vazia
 *    também é o que o RLS devolve sem sessão; alarmar aí seria falso positivo.
 *
 * ⚠️ DEPENDE DO AGENDAMENTO: o limite de 5h assume a tarefa agendada rodando
 * 24h por dia, a cada 2h (servidor 172.16.0.92). Se o agendamento mudar (ex.:
 * só em horário comercial, ou a cada 4h), o banner vai acusar "parado" em
 * janelas normais — ajuste `LIMITE_PARADO_MS` junto com o agendamento.
 */

import { FUSO_BRASILIA } from "@/lib/utils/data-local";

export const FONTES_MONITORADAS = ["veiculos", "vendas"] as const;

/**
 * 5h = 2 rodadas de 2h perdidas + 1h de folga pela duração da rodada (o sucesso
 * é gravado no FIM da execução). Com 4h, uma única rodada perdida já disparava.
 * Pressupõe sync 24h/dia a cada 2h — ver cabeçalho.
 */
export const LIMITE_PARADO_MS = 5 * 60 * 60 * 1000;

export type RegistroSync = {
  fonte: string;
  status: string;
  iniciado_em: string;
  finalizado_em: string | null;
};

export type AlertaSync =
  | { nivel: "ok" }
  /** `desde` = último sucesso mais antigo entre as fontes paradas; null = nunca teve sucesso. */
  | { nivel: "parado"; desde: Date | null; fontes: string[] }
  | { nivel: "falhou"; fontes: string[] };

const ms = (iso: string | null): number => (iso ? new Date(iso).getTime() : Number.NaN);

/** Momento em que o registro terminou (fallback: início, se `finalizado_em` estiver nulo). */
function momento(r: RegistroSync): number {
  const fim = ms(r.finalizado_em);
  return Number.isNaN(fim) ? ms(r.iniciado_em) : fim;
}

/** Último registro com status 'sucesso' da fonte (pelo momento em que terminou). */
export function ultimoSucesso(registros: RegistroSync[], fonte: string): Date | null {
  let melhor = Number.NaN;
  for (const r of registros) {
    if (r.fonte !== fonte || r.status !== "sucesso") continue;
    const t = momento(r);
    if (!Number.isNaN(t) && (Number.isNaN(melhor) || t > melhor)) melhor = t;
  }
  return Number.isNaN(melhor) ? null : new Date(melhor);
}

/** Última execução (qualquer status) da fonte, pelo `iniciado_em`. */
export function ultimaExecucao(registros: RegistroSync[], fonte: string): RegistroSync | null {
  let melhor: RegistroSync | null = null;
  for (const r of registros) {
    if (r.fonte !== fonte || Number.isNaN(ms(r.iniciado_em))) continue;
    if (!melhor || ms(r.iniciado_em) > ms(melhor.iniciado_em)) melhor = r;
  }
  return melhor;
}

export function avaliarSync(registros: RegistroSync[], agora: Date): AlertaSync {
  const paradas: string[] = [];
  const falhas: string[] = [];
  let desde: Date | null = null;
  let algumNuncaTeveSucesso = false;

  for (const fonte of FONTES_MONITORADAS) {
    const ultima = ultimaExecucao(registros, fonte);
    if (!ultima) continue; // sem registro dessa fonte → não dá pra afirmar nada
    const sucesso = ultimoSucesso(registros, fonte);
    if (!sucesso) {
      paradas.push(fonte);
      algumNuncaTeveSucesso = true;
      continue;
    }
    if (agora.getTime() - sucesso.getTime() > LIMITE_PARADO_MS) {
      paradas.push(fonte);
      if (!desde || sucesso < desde) desde = sucesso;
      continue;
    }
    if (ultima.status === "erro") falhas.push(fonte);
  }

  if (paradas.length > 0) return { nivel: "parado", desde: algumNuncaTeveSucesso ? null : desde, fontes: paradas };
  if (falhas.length > 0) return { nivel: "falhou", fontes: falhas };
  return { nivel: "ok" };
}

const FMT_DIA_HORA = new Intl.DateTimeFormat("pt-BR", {
  timeZone: FUSO_BRASILIA,
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** "26/11 às 14h" / "26/11 às 14h05", no fuso de Brasília (independe do fuso do processo). */
export function formatarDiaHora(d: Date): string {
  const partes = FMT_DIA_HORA.formatToParts(d);
  const get = (tipo: Intl.DateTimeFormatPartTypes): string => partes.find((p) => p.type === tipo)?.value ?? "";
  const min = get("minute");
  return `${get("day")}/${get("month")} às ${get("hour")}h${min === "00" ? "" : min}`;
}

/** "há 5 minutos" / "há 6 horas" / "há 7 dias" (arredonda pra baixo). */
export function formatarHaQuanto(desde: Date, agora: Date): string {
  const min = Math.max(0, Math.floor((agora.getTime() - desde.getTime()) / 60_000));
  if (min < 60) return min === 1 ? "há 1 minuto" : `há ${min} minutos`;
  const horas = Math.floor(min / 60);
  if (horas < 48) return horas === 1 ? "há 1 hora" : `há ${horas} horas`;
  const dias = Math.floor(horas / 24);
  return `há ${dias} dias`;
}

const ROTULO_FONTE: Record<string, string> = { veiculos: "estoque", vendas: "vendas" };

/** Ordem fixa (estoque antes de vendas) e só fontes conhecidas. */
function fontesOrdenadas(fontes: string[]): string[] {
  return FONTES_MONITORADAS.filter((f) => fontes.includes(f));
}

/** Sujeito com artigo + concordância do verbo: "O estoque … não é atualizado" etc. */
function sujeito(fontes: string[]): { texto: string; naoAtualizado: string } {
  const fs = fontesOrdenadas(fontes);
  const temEstoque = fs.includes("veiculos");
  const temVendas = fs.includes("vendas");
  if (temEstoque && temVendas) return { texto: "O estoque e as vendas", naoAtualizado: "não são atualizados" };
  if (temVendas) return { texto: "As vendas", naoAtualizado: "não são atualizadas" };
  return { texto: "O estoque", naoAtualizado: "não é atualizado" };
}

/** "do estoque" / "das vendas" / "do estoque e das vendas". */
function deFontes(fontes: string[]): string {
  return fontesOrdenadas(fontes)
    .map((f) => (f === "vendas" ? "das vendas" : `do ${ROTULO_FONTE[f] ?? f}`))
    .join(" e ");
}

/** Texto do banner, pra leigo. String vazia quando não há alerta. */
export function mensagemAlertaSync(alerta: AlertaSync, agora: Date): string {
  if (alerta.nivel === "ok") return "";
  if (alerta.nivel === "falhou") {
    return `A última atualização ${deFontes(alerta.fontes)} a partir do sistema NBS falhou. Os dados ainda estão recentes, mas se continuar falhando ficarão desatualizados.`;
  }
  if (!alerta.desde) {
    return `A atualização ${deFontes(alerta.fontes)} a partir do sistema NBS não concluiu nenhuma vez. Avise o Marcos.`;
  }
  const { texto, naoAtualizado } = sujeito(alerta.fontes);
  return `${texto} ${naoAtualizado} a partir do sistema NBS desde ${formatarDiaHora(alerta.desde)} (${formatarHaQuanto(alerta.desde, agora)}). Avise o Marcos.`;
}

/** Versão curta (banner minimizado). String vazia quando não há alerta. */
export function resumoAlertaSync(alerta: AlertaSync, agora: Date): string {
  if (alerta.nivel === "ok") return "";
  if (alerta.nivel === "falhou") return `Última atualização ${deFontes(alerta.fontes)} com o NBS falhou`;
  const sem = `${sujeito(alerta.fontes).texto} sem atualização do NBS`;
  return alerta.desde ? `${sem} ${formatarHaQuanto(alerta.desde, agora)}` : sem;
}

/**
 * Texto estável pro leitor de tela (sem o "há X", que muda com o tempo e faria a
 * região viva reanunciar a cada atualização). Só muda quando o alerta muda.
 */
export function anuncioAlertaSync(alerta: AlertaSync): string {
  if (alerta.nivel === "ok") return "";
  if (alerta.nivel === "falhou") return `Aviso: a última atualização ${deFontes(alerta.fontes)} a partir do sistema NBS falhou.`;
  const { texto } = sujeito(alerta.fontes);
  return alerta.desde
    ? `Atenção: ${texto.charAt(0).toLowerCase()}${texto.slice(1)} sem atualização do sistema NBS desde ${formatarDiaHora(alerta.desde)}. Avise o Marcos.`
    : `Atenção: a atualização ${deFontes(alerta.fontes)} a partir do sistema NBS não concluiu nenhuma vez. Avise o Marcos.`;
}

// ───── Indicador discreto do rodapé do menu ("● NBS atualizado há X min") ─────

/**
 * 3h = uma rodada de 2h perdida + 1h de folga. Mais sensível que o banner
 * vermelho (5h, `LIMITE_PARADO_MS`): o rodapé fica âmbar antes do banner gritar.
 */
export const LIMITE_ATRASADO_MS = 3 * 60 * 60 * 1000;

export type IndicadorSync =
  | { estado: "desconhecido" }
  | { estado: "ok" | "atrasado"; ultimo: Date; texto: string };

/** "há 5 min" / "há 4h" / "há 3 dias" (arredonda pra baixo). */
export function formatarHaCurto(desde: Date, agora: Date): string {
  const min = Math.max(0, Math.floor((agora.getTime() - desde.getTime()) / 60_000));
  if (min < 60) return `há ${min} min`;
  const horas = Math.floor(min / 60);
  if (horas < 48) return `há ${horas}h`;
  return `há ${Math.floor(horas / 24)} dias`;
}

/**
 * Estado do rodapé a partir do último `sucesso` do estoque (`veiculos`) no
 * sync_log. Sem registro (ou RLS sem sessão) → "desconhecido" (não mostra nada).
 */
export function indicadorSync(registros: RegistroSync[], agora: Date): IndicadorSync {
  const ultimo = ultimoSucesso(registros, "veiculos");
  if (!ultimo) return { estado: "desconhecido" };
  const ha = formatarHaCurto(ultimo, agora);
  if (agora.getTime() - ultimo.getTime() > LIMITE_ATRASADO_MS) {
    return { estado: "atrasado", ultimo, texto: `Sync atrasado ${ha}` };
  }
  return { estado: "ok", ultimo, texto: `NBS atualizado ${ha}` };
}
