/**
 * Parser do Excel preenchido da mesa (arquitetura §3.1–3.2). Puro: recebe os
 * bytes e devolve as linhas lidas; quem decide o que fazer é `validar.ts`.
 *
 * - A aba de dados é achada pelo CABEÇALHO (Placa + Mínimo + Compre por nas 10
 *   primeiras linhas de uma aba visível), não pelo nome nem pela posição. Se
 *   MAIS DE UMA aba tiver o cabeçalho (cópia da aba?), o parser não escolhe:
 *   devolve `VARIAS_ABAS` e a tela pede qual usar (`opcoes.aba`).
 *   As colunas também são achadas pelo rótulo: mover coluna não quebra.
 * - A marca da rodada vem da aba `_mesa`; sem ela, de `workbook.keywords`; sem
 *   ela, da linha de meta ("Rodada R014").
 * - Valor: número → direto; fórmula → resultado; texto → parse BR
 *   ("45.000", "45.000,00", "R$ 45000"); o resto → ilegível. Ao centavo.
 */

// Só tipos aqui; o exceljs é carregado em `lerArquivoMesa` (import() sob demanda).
import type ExcelJS from "exceljs";
import { parseValorBR } from "@/lib/utils/parse-br";
import { normalizarPlaca } from "@/lib/utils/placa";
import { LIMITES_MESA } from "@/lib/mesa/limites";
import { arredondarCentavo } from "@/lib/mesa/tipos";
import { ABA_OCULTA_MESA, PREFIXO_KEYWORDS_MESA } from "@/lib/mesa/xlsx-mesa";

export type ValorLido =
  | { tipo: "vazio" }
  | { tipo: "ok"; valor: number }
  | { tipo: "negativo"; valor: number }
  | { tipo: "ilegivel"; bruto: string };

export type LinhaArquivo = {
  /** Número da linha no Excel (1-based), para as mensagens. */
  linha: number;
  id: number | null;
  placa: string | null;
  chassi: string | null;
  /** "Placa (conferência)" da mesma linha; null = vazia ou coluna ausente. */
  placaConferencia: string | null;
  minimo: ValorLido;
  compre: ValorLido;
  observacao: string | null;
};

export type MarcaRodada = {
  fonte: "aba" | "keywords" | "meta";
  rodadaId: string | null;
  numero: number | null;
};

export type ErroArquivoMesa =
  | { codigo: "FORMATO_INVALIDO"; extensao: string }
  | { codigo: "ARQUIVO_GRANDE_DEMAIS"; bytes: number }
  | { codigo: "LINHAS_DEMAIS"; linhas: number }
  | { codigo: "ARQUIVO_ILEGIVEL" }
  | { codigo: "SEM_CABECALHO"; faltando: string[] }
  | { codigo: "VARIAS_ABAS"; abas: string[] };

export type ArquivoLido =
  | {
      ok: true;
      aba: string;
      marca: MarcaRodada | null;
      temColunaId: boolean;
      temObservacao: boolean;
      temPlacaConferencia: boolean;
      linhas: LinhaArquivo[];
    }
  | { ok: false; erro: ErroArquivoMesa };

/** Sem acento, sem caixa, só letras e números ("Mínimo (R$)" → "minimor"). */
export function normalizarRotulo(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

type ChaveColuna = "id" | "chassi" | "placa" | "placaConferencia" | "minimo" | "compre" | "observacao";

function chaveDoRotulo(rotulo: string): ChaveColuna | null {
  const n = normalizarRotulo(rotulo);
  if (n === "id") return "id";
  if (n === "chassi") return "chassi";
  if (n === "placa") return "placa";
  if (n.startsWith("placaconf")) return "placaConferencia";
  if (n.startsWith("minimo")) return "minimo";
  if (n.startsWith("comprepor")) return "compre";
  if (n.startsWith("observacao")) return "observacao";
  return null;
}

const ROTULO_OBRIGATORIO: Record<"placa" | "minimo" | "compre", string> = {
  placa: "Placa",
  minimo: "Mínimo",
  compre: "Compre por",
};

/** Mensagem pt-BR de um erro de arquivo (tela de upload). */
export function mensagemErroArquivoMesa(e: ErroArquivoMesa): string {
  switch (e.codigo) {
    case "FORMATO_INVALIDO":
      return `Esse arquivo é .${e.extensao || "?"}. Peça para salvar como Pasta de Trabalho do Excel (.xlsx) ou digite os valores aqui.`;
    case "ARQUIVO_GRANDE_DEMAIS":
      return `Arquivo grande demais (${(e.bytes / 1024 / 1024).toFixed(1)} MB). O limite é 5 MB.`;
    case "LINHAS_DEMAIS":
      return `O arquivo tem ${e.linhas} linhas; o limite é ${LIMITES_MESA.arquivoMaxLinhas}.`;
    case "ARQUIVO_ILEGIVEL":
      return "Não consegui abrir esse Excel. Salve de novo como .xlsx ou digite os valores aqui.";
    case "SEM_CABECALHO":
      return `Não achei a coluna ${e.faltando.join(", ")}. Alguém pode ter apagado o cabeçalho ou copiado os dados para um arquivo novo. Use o arquivo original ou digite os valores aqui.`;
    case "VARIAS_ABAS":
      return `O arquivo tem ${e.abas.length} abas com as colunas da mesa (${e.abas.map((a) => `"${a}"`).join(", ")}). Escolha qual aba usar.`;
  }
}

/** Checagem barata antes de ler (extensão e tamanho). */
export function checarArquivoMesa(nome: string, bytes: number): ErroArquivoMesa | null {
  const ext = (/\.([^.]+)$/.exec(nome)?.[1] ?? "").toLowerCase();
  if (ext !== "xlsx") return { codigo: "FORMATO_INVALIDO", extensao: ext };
  if (bytes > LIMITES_MESA.arquivoMaxBytes) return { codigo: "ARQUIVO_GRANDE_DEMAIS", bytes };
  return null;
}

/** Valor "cru" de uma célula do ExcelJS: número, texto ou null (vazio). Fórmula → resultado. */
function celulaCrua(v: ExcelJS.CellValue): number | string | null | { outro: string } {
  if (v == null) return null;
  if (typeof v === "number") return v;
  if (typeof v === "string") return v;
  if (typeof v === "boolean") return { outro: String(v) };
  if (v instanceof Date) return { outro: v.toISOString() };
  if (typeof v === "object") {
    if ("result" in v) {
      const r = (v as { result?: unknown }).result;
      if (typeof r === "number" || typeof r === "string") return r;
      if (r == null) return { outro: "fórmula sem resultado" };
      return { outro: String(r) };
    }
    if ("formula" in v || "sharedFormula" in v) return { outro: "fórmula sem resultado" };
    if ("richText" in v) return v.richText.map((t) => t.text).join("");
    if ("text" in v && typeof (v as { text: unknown }).text === "string") return (v as { text: string }).text;
    if ("error" in v) return { outro: String((v as { error: unknown }).error) };
  }
  return { outro: String(v) };
}

function texto(v: ExcelJS.CellValue): string | null {
  const c = celulaCrua(v);
  if (c == null) return null;
  if (typeof c === "number") return String(c);
  if (typeof c === "string") return c.trim() || null;
  return null;
}

/** Lê um valor monetário de célula (ver regras no topo). */
export function lerValorCelula(v: ExcelJS.CellValue): ValorLido {
  const c = celulaCrua(v);
  if (c == null) return { tipo: "vazio" };
  if (typeof c === "number") {
    if (!Number.isFinite(c)) return { tipo: "ilegivel", bruto: String(c) };
    if (c < 0) return { tipo: "negativo", valor: arredondarCentavo(c) };
    return { tipo: "ok", valor: arredondarCentavo(c) };
  }
  if (typeof c === "string") {
    const s = c.trim();
    if (s === "" || s === "-" || s === "—") return { tipo: "vazio" };
    const n = parseValorBR(s);
    if (n != null) return { tipo: "ok", valor: arredondarCentavo(n) };
    const semSinal = s.replace(/^-\s*/, "").replace(/^R\$\s*-\s*/i, "");
    if (semSinal !== s) {
      const neg = parseValorBR(semSinal);
      if (neg != null) return { tipo: "negativo", valor: -arredondarCentavo(neg) };
    }
    return { tipo: "ilegivel", bruto: s };
  }
  return { tipo: "ilegivel", bruto: c.outro };
}

function lerId(v: ExcelJS.CellValue): number | null {
  const c = celulaCrua(v);
  if (typeof c === "number") return Number.isSafeInteger(c) && c > 0 ? c : null;
  if (typeof c === "string" && /^\d+$/.test(c.trim())) {
    const n = Number(c.trim());
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }
  return null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function marcaDaAba(wb: ExcelJS.Workbook): MarcaRodada | null {
  const ws = wb.getWorksheet(ABA_OCULTA_MESA);
  if (!ws) return null;
  let rodadaId: string | null = null;
  let numero: number | null = null;
  for (let r = 1; r <= Math.min(ws.rowCount, 10); r++) {
    const row = ws.getRow(r);
    const chave = texto(row.getCell(1).value);
    if (chave === "rodada_id") {
      const t = texto(row.getCell(2).value);
      if (t && UUID_RE.test(t)) rodadaId = t.toLowerCase();
    } else if (chave === "numero") {
      numero = lerId(row.getCell(2).value);
    }
  }
  return rodadaId || numero ? { fonte: "aba", rodadaId, numero } : null;
}

function marcaDasKeywords(wb: ExcelJS.Workbook): MarcaRodada | null {
  const k = (wb.keywords ?? "").trim();
  if (!k.startsWith(PREFIXO_KEYWORDS_MESA)) return null;
  const id = k.slice(PREFIXO_KEYWORDS_MESA.length).trim();
  return UUID_RE.test(id) ? { fonte: "keywords", rodadaId: id.toLowerCase(), numero: null } : null;
}

function marcaDaMeta(ws: ExcelJS.Worksheet, ateLinha: number): MarcaRodada | null {
  for (let r = 1; r <= ateLinha; r++) {
    const row = ws.getRow(r);
    for (let c = 1; c <= Math.min(row.cellCount, 40); c++) {
      const t = texto(row.getCell(c).value);
      const m = t ? /rodada\s+r?0*(\d+)/i.exec(t) : null;
      if (m) return { fonte: "meta", rodadaId: null, numero: Number(m[1]) };
    }
  }
  return null;
}

type Cabecalho = { linha: number; colunas: Map<ChaveColuna, number> };

function acharCabecalho(ws: ExcelJS.Worksheet): { achado: Cabecalho | null; melhor: Cabecalho | null } {
  let melhor: Cabecalho | null = null;
  for (let r = 1; r <= Math.min(ws.rowCount, 10); r++) {
    const row = ws.getRow(r);
    const colunas = new Map<ChaveColuna, number>();
    for (let c = 1; c <= row.cellCount; c++) {
      const t = texto(row.getCell(c).value);
      const k = t ? chaveDoRotulo(t) : null;
      if (k && !colunas.has(k)) colunas.set(k, c);
    }
    const cab = { linha: r, colunas };
    if (colunas.has("placa") && colunas.has("minimo") && colunas.has("compre")) return { achado: cab, melhor: cab };
    if (!melhor || colunas.size > melhor.colunas.size) melhor = cab;
  }
  return { achado: null, melhor };
}

/** Lê o XLSX preenchido. Nunca lança: falha vira `{ ok: false, erro }`. */
export async function lerArquivoMesa(
  buffer: ArrayBuffer | Uint8Array,
  opcoes: { aba?: string } = {},
): Promise<ArquivoLido> {
  const { default: excel } = await import("exceljs");
  const wb = new excel.Workbook();
  try {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    await wb.xlsx.load(bytes as unknown as ArrayBuffer);
  } catch {
    return { ok: false, erro: { codigo: "ARQUIVO_ILEGIVEL" } };
  }

  const visiveis = wb.worksheets.filter((w) => w.state === "visible" && w.name !== ABA_OCULTA_MESA);
  const candidatas: { ws: ExcelJS.Worksheet; cab: Cabecalho }[] = [];
  let melhor: Cabecalho | null = null;
  for (const ws of visiveis) {
    const r = acharCabecalho(ws);
    if (r.achado) candidatas.push({ ws, cab: r.achado });
    else if (r.melhor && (!melhor || r.melhor.colunas.size > melhor.colunas.size)) melhor = r.melhor;
  }
  let dados: { ws: ExcelJS.Worksheet; cab: Cabecalho } | null = null;
  if (opcoes.aba != null) {
    dados = candidatas.find((c) => c.ws.name === opcoes.aba) ?? null;
  } else if (candidatas.length > 1) {
    return { ok: false, erro: { codigo: "VARIAS_ABAS", abas: candidatas.map((c) => c.ws.name) } };
  } else {
    dados = candidatas[0] ?? null;
  }
  if (!dados) {
    const tem = melhor?.colunas ?? new Map<ChaveColuna, number>();
    const faltando = (["placa", "minimo", "compre"] as const)
      .filter((k) => !tem.has(k))
      .map((k) => ROTULO_OBRIGATORIO[k]);
    return { ok: false, erro: { codigo: "SEM_CABECALHO", faltando } };
  }

  const { ws, cab } = dados;
  const total = ws.rowCount - cab.linha;
  if (total > LIMITES_MESA.arquivoMaxLinhas) return { ok: false, erro: { codigo: "LINHAS_DEMAIS", linhas: total } };

  const marca = marcaDaAba(wb) ?? marcaDasKeywords(wb) ?? marcaDaMeta(ws, cab.linha - 1);
  const col = cab.colunas;
  const cel = (row: ExcelJS.Row, k: ChaveColuna): ExcelJS.CellValue => {
    const c = col.get(k);
    return c ? row.getCell(c).value : null;
  };

  const linhas: LinhaArquivo[] = [];
  for (let r = cab.linha + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const id = lerId(cel(row, "id"));
    const placaTxt = texto(cel(row, "placa"));
    const placa = placaTxt && placaTxt !== "—" ? placaTxt : null;
    const chassiTxt = texto(cel(row, "chassi"));
    const chassi = chassiTxt && chassiTxt !== "—" ? chassiTxt.toUpperCase() : null;
    const placaConfTxt = texto(cel(row, "placaConferencia"));
    const placaConferencia = placaConfTxt && placaConfTxt !== "—" ? placaConfTxt : null;
    const minimo = lerValorCelula(cel(row, "minimo"));
    const compre = lerValorCelula(cel(row, "compre"));
    const observacao = texto(cel(row, "observacao"));
    // Linha em branco: ignorada em silêncio.
    if (id == null && !placa && !chassi && minimo.tipo === "vazio" && compre.tipo === "vazio" && !observacao) continue;
    linhas.push({ linha: r, id, placa, chassi, placaConferencia, minimo, compre, observacao });
  }

  return {
    ok: true,
    aba: ws.name,
    marca,
    temColunaId: col.has("id"),
    temObservacao: col.has("observacao"),
    temPlacaConferencia: col.has("placaConferencia"),
    linhas,
  };
}

// ─── Casamento (§3.2) ────────────────────────────────────────────────────────

export type ItemCasavel = { id: number; placa: string; chassi: string };

export type ViaCasamento = "id" | "placa" | "chassi";

export type LinhaCasada = LinhaArquivo & {
  itemId: number;
  via: ViaCasamento;
  /** ID de um carro e placa de outro (linha colada por cima?). */
  conflitoIdPlaca: boolean;
};

export type ResultadoCasamento = {
  casadas: LinhaCasada[];
  foraDaRodada: LinhaArquivo[];
  contagem: { por_id: number; por_placa: number; por_chassi: number };
};

/** Casa cada linha com um item da rodada: ID → placa → chassi. */
export function casarLinhas(linhas: readonly LinhaArquivo[], itens: readonly ItemCasavel[]): ResultadoCasamento {
  const porId = new Map(itens.map((i) => [i.id, i]));
  const porPlaca = new Map(itens.map((i) => [normalizarPlaca(i.placa), i]));
  const porChassi = new Map(itens.map((i) => [normalizarPlaca(i.chassi), i]));
  const casadas: LinhaCasada[] = [];
  const foraDaRodada: LinhaArquivo[] = [];
  const contagem = { por_id: 0, por_placa: 0, por_chassi: 0 };

  for (const l of linhas) {
    const placaNorm = normalizarPlaca(l.placa);
    const doId = l.id != null ? porId.get(l.id) : undefined;
    if (doId) {
      const conflito = placaNorm !== "" && placaNorm !== normalizarPlaca(doId.placa);
      casadas.push({ ...l, itemId: doId.id, via: "id", conflitoIdPlaca: conflito });
      contagem.por_id++;
      continue;
    }
    const daPlaca = placaNorm ? porPlaca.get(placaNorm) : undefined;
    if (daPlaca) {
      casadas.push({ ...l, itemId: daPlaca.id, via: "placa", conflitoIdPlaca: false });
      contagem.por_placa++;
      continue;
    }
    const doChassi = l.chassi ? porChassi.get(normalizarPlaca(l.chassi)) : undefined;
    if (doChassi) {
      casadas.push({ ...l, itemId: doChassi.id, via: "chassi", conflitoIdPlaca: false });
      contagem.por_chassi++;
      continue;
    }
    foraDaRodada.push(l);
  }
  return { casadas, foraDaRodada, contagem };
}
