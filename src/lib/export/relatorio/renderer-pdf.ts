/**
 * RENDERER PDF DO MOTOR GENÉRICO (A4 paisagem, jsPDF + autotable)
 *
 * Mesmo `RelatorioMontado` do XLSX: mesmas colunas, mesma ordem, mesmo título/meta, linhas
 * TOTAIS/MÉDIA no fim. Colunas preenchíveis e em branco saem com fundo amarelo claro.
 * Usado pelo "Baixar PDF" e pelo "Imprimir" dos relatórios salvos (um caminho só: o que
 * se imprime é o PDF).
 */
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import type { ColunaFormato, ValorColuna } from "@/lib/export/relatorio/tipos";
import type { ColunaResolvida, RelatorioMontado } from "@/lib/export/relatorio/motor";

export type RenderMetaPDF = {
  titulo: string;
  linhaMeta: string;
  rodape?: string;
};

export type OpcoesPDF = {
  /** Linhas vazias no fim, para escrever à mão (impressão). */
  linhasEmBranco?: number;
  /** Altura mínima da linha em mm (maior = mais espaço para escrever). */
  alturaLinha?: number;
};

const FMT_INT = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });

/** Texto da célula como no XLSX (moeda sem centavos, km com "km", null = "—"). */
export function textoCelulaPdf(valor: ValorColuna, col: ColunaResolvida): string {
  if (valor == null) return col.branco || col.preenchivel ? "" : "—";
  if (typeof valor === "string") return valor;
  if (valor instanceof Date) return `${String(valor.getUTCDate()).padStart(2, "0")}/${String(valor.getUTCMonth() + 1).padStart(2, "0")}/${valor.getUTCFullYear()}`;
  const f: ColunaFormato = col.formato;
  if (f === "moeda") return `R$ ${FMT_INT.format(Math.round(valor))}`;
  if (f === "km") return `${FMT_INT.format(Math.round(valor))} km`;
  if (f === "percentual") return `${valor.toFixed(1).replace(".", ",")}%`;
  if (f === "numero") return FMT_INT.format(valor);
  return String(valor);
}

const AMARELO: [number, number, number] = [255, 251, 235];
const TOTAL: [number, number, number] = [219, 234, 254];

function alinhar(f: ColunaFormato): "left" | "right" | "center" {
  if (f === "moeda" || f === "km" || f === "numero" || f === "percentual") return "right";
  if (f === "ano") return "center";
  return "left";
}

export function renderRelatorioPDF(montado: RelatorioMontado, meta: RenderMetaPDF, opcoes: OpcoesPDF = {}): jsPDF {
  const { colunas, linhas, totais, media } = montado;
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margem = 8;

  doc.setFillColor(30, 64, 175);
  doc.rect(0, 0, pageWidth, 13, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text(meta.titulo, pageWidth / 2, 8.8, { align: "center" });

  doc.setFillColor(243, 244, 246);
  doc.rect(0, 13, pageWidth, 8, "F");
  doc.setTextColor(17, 24, 39);
  doc.setFontSize(8.5);
  doc.text(doc.splitTextToSize(meta.linhaMeta, pageWidth - 2 * margem)[0] ?? "", margem, 18.3);

  const body: string[][] = linhas.map((l) => colunas.map((c, i) => textoCelulaPdf(l[i] ?? null, c)));
  for (let i = 0; i < (opcoes.linhasEmBranco ?? 0); i++) body.push(colunas.map(() => ""));
  const nDados = body.length;
  const agregadas = [totais, media].filter((a): a is NonNullable<typeof a> => a != null);
  for (const a of agregadas) {
    body.push(colunas.map((c, i) => (i === a.rotuloColIndex ? a.rotulo : a.celulas[i] == null ? "" : textoCelulaPdf(a.celulas[i], c))));
  }

  // Fonte menor quando há muitas colunas (14 colunas do Pátio cabem em 7,5 pt).
  const fonte = colunas.length > 16 ? 6.5 : colunas.length > 12 ? 7.5 : 8.5;

  autoTable(doc, {
    startY: 23,
    margin: { left: margem, right: margem, top: 23, bottom: 12 },
    head: [colunas.map((c) => c.label)],
    body,
    showHead: "everyPage",
    theme: "grid",
    styles: {
      fontSize: fonte,
      cellPadding: 1.2,
      lineColor: [209, 213, 219],
      lineWidth: 0.1,
      textColor: [17, 24, 39],
      overflow: "linebreak",
      minCellHeight: opcoes.alturaLinha ?? 0,
      valign: "middle",
    },
    headStyles: { fillColor: [229, 231, 235], textColor: [17, 24, 39], fontStyle: "bold", halign: "center", valign: "middle" },
    columnStyles: Object.fromEntries(colunas.map((c, i) => [i, { halign: alinhar(c.formato) }])),
    didParseCell: (d) => {
      if (d.section !== "body") return;
      const col = colunas[d.column.index];
      if (d.row.index >= nDados) {
        d.cell.styles.fillColor = TOTAL;
        d.cell.styles.fontStyle = "bold";
        return;
      }
      if (col && (col.branco || col.preenchivel)) d.cell.styles.fillColor = AMARELO;
    },
    didDrawPage: () => {
      doc.setFontSize(7);
      doc.setTextColor(100, 116, 139);
      const pagina = doc.getNumberOfPages();
      doc.text(meta.rodape ?? "Navesa Mesa", margem, pageHeight - 5);
      doc.text(`Página ${pagina}`, pageWidth - margem, pageHeight - 5, { align: "right" });
    },
  });

  return doc;
}

export function pdfParaBlob(doc: jsPDF): Blob {
  return new Blob([doc.output("arraybuffer")], { type: "application/pdf" });
}
