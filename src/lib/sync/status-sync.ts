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
 *    antigo que 4h (= 2 rodadas perdidas), ou a fonte rodou mas nunca teve sucesso.
 *  - "falhou" (amarelo): nada parado, mas a última rodada de alguma fonte
 *    principal terminou em `erro`.
 *  - Sem nenhum registro das fontes principais → "ok" (não alerta). Lista vazia
 *    também é o que o RLS devolve sem sessão; alarmar aí seria falso positivo.
 */

import { FUSO_BRASILIA } from "@/lib/utils/data-local";

export const FONTES_MONITORADAS = ["veiculos", "vendas"] as const;

/** 4h = 2 rodadas de 2h perdidas. */
export const LIMITE_PARADO_MS = 4 * 60 * 60 * 1000;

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

/** Texto do banner, pra leigo. String vazia quando não há alerta. */
export function mensagemAlertaSync(alerta: AlertaSync, agora: Date): string {
  if (alerta.nivel === "ok") return "";
  if (alerta.nivel === "falhou") {
    return "A última atualização automática com o NBS falhou. Os dados ainda estão recentes, mas se continuar falhando ficarão desatualizados.";
  }
  if (!alerta.desde) {
    return "A sincronização com o NBS não concluiu nenhuma atualização. Os dados podem estar desatualizados — avise o responsável.";
  }
  return `Os dados não são atualizados desde ${formatarDiaHora(alerta.desde)} (${formatarHaQuanto(alerta.desde, agora)}). A sincronização com o NBS está parada — avise o responsável.`;
}
