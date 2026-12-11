/**
 * CÉLULA PREENCHÍVEL (PURO): leitura do que a pessoa digitou, formatação e a máquina de estado
 * da trava otimista do lado do cliente (RPC `relatorio_salvar_valor`, migration 060 §7.4).
 *
 *   ok          → grava; a célula passa a ter a versão nova do servidor.
 *   sem_mudanca → nada gravado (valor igual); a célula assume o que o servidor tem.
 *   conflito    → nada gravado: outra pessoa mudou antes. A célula guarda o MEU valor e o
 *                 DELA e pede decisão: [Manter o meu] (regrava com a versão dela) ou
 *                 [Usar o dela] (descarta o meu).
 * Realtime de outra pessoa nunca apaga um rascunho que estou digitando: só atualiza o
 * "servidor"; se eu salvar com a versão velha, o conflito aparece pelo caminho normal.
 */
import type { FormatoPreenchivel } from "@/lib/relatorios/definicao";

export type ValorCelula = number | string | null;

/** Linha de `relatorio_valor` como o PostgREST devolve (numeric pode vir string). */
export type LinhaValor = {
  relatorio_id: string;
  chassi: string;
  coluna_id: string;
  valor_num: number | string | null;
  valor_texto: string | null;
  versao: number;
  atualizado_em: string;
  atualizado_por: string | null;
};

export type CelulaServidor = { valor: ValorCelula; versao: number; em: string; por: string | null };

export function celulaDaLinha(l: LinhaValor): CelulaServidor {
  const n = l.valor_num == null ? null : Number(l.valor_num);
  return {
    valor: l.valor_texto != null ? l.valor_texto : n != null && Number.isFinite(n) ? n : null,
    versao: Number(l.versao),
    em: l.atualizado_em,
    por: l.atualizado_por,
  };
}

export type StatusCelula = "ocioso" | "salvando" | "erro" | "conflito";

export type EstadoCelula = {
  servidor: CelulaServidor | null;
  status: StatusCelula;
  /** Valor que eu tentei gravar (salvando/erro/conflito). */
  meu?: ValorCelula;
  erro?: string;
  /** Em conflito: o que está no banco agora (null = a célula não existe mais lá). */
  dela?: CelulaServidor | null;
};

export const CELULA_VAZIA: EstadoCelula = { servidor: null, status: "ocioso" };

export type RespostaSalvarValor = {
  status: "ok" | "sem_mudanca" | "conflito";
  celula: LinhaValor | null;
};

/** Versão que a tela manda como `p_versao_esperada` (0 = célula nova). */
export function versaoEsperada(e: EstadoCelula): number {
  return e.servidor?.versao ?? 0;
}

export function iniciarSalvar(e: EstadoCelula, meu: ValorCelula): EstadoCelula {
  return { servidor: e.servidor, status: "salvando", meu };
}

export function aplicarResposta(e: EstadoCelula, r: RespostaSalvarValor): EstadoCelula {
  const srv = r.celula ? celulaDaLinha(r.celula) : null;
  if (r.status === "ok") return { servidor: srv, status: "ocioso" };
  if (r.status === "sem_mudanca") return { servidor: srv ?? (e.meu == null ? null : e.servidor), status: "ocioso" };
  return { servidor: srv, status: "conflito", meu: e.meu, dela: srv };
}

export function aplicarErro(e: EstadoCelula, mensagem: string): EstadoCelula {
  return { ...e, status: "erro", erro: mensagem };
}

/** [Manter o meu]: regravar o meu valor esperando a versão DELA. */
export function manterOMeu(e: EstadoCelula): { valor: ValorCelula; versaoEsperada: number } | null {
  if (e.status !== "conflito") return null;
  return { valor: e.meu ?? null, versaoEsperada: e.dela?.versao ?? 0 };
}

/** [Usar o dela]: descarta o meu. */
export function usarODela(e: EstadoCelula): EstadoCelula {
  if (e.status !== "conflito") return e;
  return { servidor: e.dela ?? null, status: "ocioso" };
}

/** Mudança vinda do Realtime/recarga: nunca rebaixa versão; não mexe no meu rascunho. */
export function aplicarServidor(e: EstadoCelula, srv: CelulaServidor): EstadoCelula {
  if (e.status === "conflito") return (e.dela?.versao ?? 0) >= srv.versao ? e : { ...e, dela: srv };
  if (e.servidor && e.servidor.versao >= srv.versao) return e;
  return { ...e, servidor: srv };
}

// ─── Entrada e formatação ─────────────────────────────────────────────────────

export type Leitura = { ok: true; valor: ValorCelula } | { ok: false; erro: string };

const MAX_NUM = 9_999_999_999.99;

/**
 * Lê o texto digitado. Moeda/número em pt-BR: "152.000", "152000", "152.000,50", "R$ 1.234".
 * Vazio = apaga (null). Negativo é recusado (Q5).
 */
export function lerEntrada(texto: string, formato: FormatoPreenchivel): Leitura {
  const t = texto.trim();
  if (formato === "texto") {
    if (t === "") return { ok: true, valor: null };
    if (t.length > 1000) return { ok: false, erro: "Texto passa de 1000 caracteres." };
    return { ok: true, valor: t };
  }
  if (t === "") return { ok: true, valor: null };
  let s = t.replace(/R\$/gi, "").replace(/\s/g, "");
  if (s.includes("-")) return { ok: false, erro: "Não aceita valor negativo." };
  if (!/^[0-9.,]+$/.test(s)) return { ok: false, erro: "Digite só números (ex.: 152.000)." };
  if (s.includes(",")) {
    if (s.indexOf(",") !== s.lastIndexOf(",")) return { ok: false, erro: "Número inválido." };
    s = s.replace(/\./g, "").replace(",", ".");
  } else if (s.includes(".")) {
    const partes = s.split(".");
    const milhar = partes[0]!.length >= 1 && partes[0]!.length <= 3 && partes.slice(1).every((p) => p.length === 3);
    if (milhar) s = partes.join("");
    else if (formato === "moeda") {
      // "150.00" / "1.5": ponto que não é milhar exato é ambíguo em dinheiro (centavos? milhar?).
      return { ok: false, erro: "Use vírgula nos centavos (150,00) e ponto só no milhar (150.000)." };
    } else s = partes.length === 2 ? s : "";
  }
  // Dinheiro tem centavo: "1,234" ou "10,005" não é valor de moeda (arredondar esconderia o erro).
  if (formato === "moeda" && /\.\d{3,}$/.test(s)) return { ok: false, erro: "Moeda aceita no máximo 2 casas nos centavos (ex.: 150,25)." };
  const n = Number(s);
  if (s === "" || !Number.isFinite(n)) return { ok: false, erro: "Número inválido." };
  if (n > MAX_NUM) return { ok: false, erro: "Número grande demais." };
  return { ok: true, valor: Math.round(n * 100) / 100 };
}

const FMT_INT = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });
const FMT_DEC = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "152.000" / "152.000,50" (moeda sem "R$" na célula; o cabeçalho diz que é moeda). */
export function formatarValor(v: ValorCelula, formato: FormatoPreenchivel): string {
  if (v == null) return "";
  if (typeof v === "string") return v;
  if (formato === "texto") return String(v);
  return Number.isInteger(v) ? FMT_INT.format(v) : FMT_DEC.format(v);
}

/** Igualdade de valor (número exato ao centavo). */
export function mesmoValor(a: ValorCelula, b: ValorCelula): boolean {
  if (a == null || b == null) return a == null && b == null;
  if (typeof a === "number" && typeof b === "number") return Math.round(a * 100) === Math.round(b * 100);
  return a === b;
}
