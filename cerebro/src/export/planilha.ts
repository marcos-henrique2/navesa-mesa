/**
 * Renderer genérico de planilha (XLSX com ExcelJS e CSV), no espírito de
 * src/lib/export/relatorio/renderer-xlsx.ts do app: título NAVESA, linha de meta, cabeçalho
 * colorido, 3 linhas congeladas, AutoFilter, larguras por formato e linha de TOTAIS no fim.
 *
 * Os valores gravados nas células são os CRUS calculados pelo servidor (as mesmas funções das
 * tools); arredondamento só na exibição (numFmt). O modelo nunca digita número: ele só escolhe
 * a fonte e os filtros (ver tools/exportar.ts).
 */
import ExcelJS from "exceljs";

export type FormatoColuna = "texto" | "moeda" | "numero" | "inteiro" | "percentual" | "data" | "km";

export type ColunaPlanilha = { chave: string; rotulo: string; formato: FormatoColuna };

export type Planilha = {
  titulo: string;
  meta: string;
  aba: string;
  colunas: ColunaPlanilha[];
  linhas: Record<string, unknown>[];
  /** Chaves somadas na linha TOTAIS (só numéricas). */
  totais?: string[];
};

const COR = {
  tituloBg: "FF0F2542",
  tituloFg: "FFFFFFFF",
  metaBg: "FFF1F4FA",
  headerBg: "FFDBE5F2",
  borda: "FFCBD5E1",
  totalBg: "FFDBEAFE",
} as const;

const NUMFMT: Record<FormatoColuna, string | undefined> = {
  texto: undefined,
  moeda: '"R$ "#,##0.00;[Red]-"R$ "#,##0.00',
  numero: "#,##0.00",
  inteiro: "#,##0",
  percentual: '0.0"%"',
  data: "dd/mm/yyyy",
  km: '#,##0" km"',
};

const LARGURA: Record<FormatoColuna, number> = {
  texto: 24, moeda: 17, numero: 14, inteiro: 11, percentual: 11, data: 12, km: 13,
};

/** Converte "YYYY-MM-DD" em Date local (Excel mostra o mesmo dia). Outros valores passam. */
function valorCelula(v: unknown, formato: FormatoColuna): ExcelJS.CellValue {
  if (v == null) return null;
  if (formato === "data" && typeof v === "string") {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
    if (m) return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  }
  if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") {
    return typeof v === "boolean" ? (v ? "sim" : "não") : v;
  }
  if (v instanceof Date) return v;
  return JSON.stringify(v);
}

/** Excel limita nome de aba a 31 caracteres e proíbe : \ / ? * [ ]. */
export function nomeAba(s: string): string {
  return s.replace(/[:\\/?*[\]]/g, " ").trim().slice(0, 31) || "Dados";
}

export function somarTotais(p: Planilha): Record<string, number> {
  const out: Record<string, number> = {};
  for (const k of p.totais ?? []) {
    out[k] = p.linhas.reduce((a, l) => a + (typeof l[k] === "number" ? (l[k] as number) : 0), 0);
  }
  return out;
}

export async function gerarXlsx(p: Planilha): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Cérebro Navesa";
  wb.created = new Date();
  const ws = wb.addWorksheet(nomeAba(p.aba), { views: [{ state: "frozen", ySplit: 3 }] });
  const n = p.colunas.length;

  ws.addRow([p.titulo]);
  ws.mergeCells(1, 1, 1, Math.max(1, n));
  const t = ws.getCell(1, 1);
  t.font = { bold: true, size: 13, color: { argb: COR.tituloFg } };
  t.fill = { type: "pattern", pattern: "solid", fgColor: { argb: COR.tituloBg } };
  ws.getRow(1).height = 22;

  ws.addRow([p.meta]);
  ws.mergeCells(2, 1, 2, Math.max(1, n));
  const m = ws.getCell(2, 1);
  m.font = { italic: true, size: 9 };
  m.fill = { type: "pattern", pattern: "solid", fgColor: { argb: COR.metaBg } };

  const header = ws.addRow(p.colunas.map((c) => c.rotulo));
  header.eachCell((cell) => {
    cell.font = { bold: true };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: COR.headerBg } };
    cell.border = { bottom: { style: "thin", color: { argb: COR.borda } } };
    cell.alignment = { vertical: "middle", wrapText: true };
  });

  for (const l of p.linhas) ws.addRow(p.colunas.map((c) => valorCelula(l[c.chave], c.formato)));

  if (p.totais?.length) {
    const tot = somarTotais(p);
    const row = ws.addRow(p.colunas.map((c, i) => (i === 0 ? "TOTAIS" : c.chave in tot ? tot[c.chave] : null)));
    row.eachCell((cell) => {
      cell.font = { bold: true };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: COR.totalBg } };
    });
  }

  p.colunas.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    col.width = LARGURA[c.formato];
    const fmt = NUMFMT[c.formato];
    if (fmt) col.numFmt = fmt;
  });
  ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: Math.max(1, n) } };

  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Número no padrão do Excel pt-BR (vírgula decimal, sem milhar). */
function numeroBr(v: number): string {
  return String(Math.round(v * 100) / 100).replace(".", ",");
}

function celulaCsv(v: unknown, formato: FormatoColuna): string {
  if (v == null) return "";
  let s: string;
  // texto = valor bruto (ex.: consulta_sql): sem arredondar, só a vírgula decimal.
  if (typeof v === "number") s = formato === "inteiro" || formato === "km" ? String(v) : formato === "texto" ? String(v).replace(".", ",") : numeroBr(v);
  else if (typeof v === "boolean") s = v ? "sim" : "não";
  else if (formato === "data" && typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)) s = `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}`;
  else s = typeof v === "string" ? v : JSON.stringify(v);
  // Neutraliza fórmula (CSV injection) e escapa aspas.
  if (/^[=+\-@\t\r]/.test(s) && typeof v !== "number") s = `'${s}`;
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV para Excel pt-BR: UTF-8 com BOM, separador ';', vírgula decimal. */
export function gerarCsv(p: Planilha): Buffer {
  const linhas = [p.colunas.map((c) => celulaCsv(c.rotulo, "texto")).join(";")];
  for (const l of p.linhas) linhas.push(p.colunas.map((c) => celulaCsv(l[c.chave], c.formato)).join(";"));
  if (p.totais?.length) {
    const tot = somarTotais(p);
    linhas.push(p.colunas.map((c, i) => (i === 0 ? "TOTAIS" : c.chave in tot ? celulaCsv(tot[c.chave], c.formato) : "")).join(";"));
  }
  return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(linhas.join("\r\n") + "\r\n", "utf8")]);
}
