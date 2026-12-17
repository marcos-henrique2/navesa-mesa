/**
 * EXPORT de relatório salvo pelo motor atual (`montarRelatorio`): XLSX (renderer-xlsx), PDF e
 * impressão (renderer-pdf). Colunas na ordem da definição (Loja 1ª se escolhida, depois Placa); preenchíveis
 * saem COM o valor digitado, fundo amarelo. "Saíram" fica fora (quem chama passa só os membros).
 */
import { CATALOGO_ESTOQUE, type VeiculoExportavel } from "@/lib/export/colunas-estoque";
import { montarRelatorio, type RelatorioMontado } from "@/lib/export/relatorio/motor";
import { RELATORIO_DEF_VERSION, type ColunaSaida, type FiltroExtraRelatorio, type RelatorioDef } from "@/lib/export/relatorio/tipos";
import { colunasVisiveis, type DefinicaoRelatorio } from "@/lib/relatorios/definicao";
import type { ValorCelula } from "@/lib/relatorios/celula";

const AMARELO = "FFFFFBEB";

export function construirDefSalvo(nome: string, def: DefinicaoRelatorio, extras: readonly FiltroExtraRelatorio[]): RelatorioDef {
  const colunas: ColunaSaida[] = colunasVisiveis(def).map((c) =>
    c.tipo === "catalogo"
      ? { tipo: "catalogo", key: c.key, ...(c.labelOverride ? { labelOverride: c.labelOverride } : {}) }
      : { tipo: "preenchivel", id: c.id, label: c.label, formato: c.formato, corFundo: AMARELO },
  );
  return {
    schemaVersion: RELATORIO_DEF_VERSION,
    id: "relatorio-salvo",
    nome: `NAVESA — ${nome.toUpperCase()}`,
    fonte: "estoque",
    filtros: { extras: [...extras] },
    colunas,
    totais: def.totais,
    saida: "xlsx",
  };
}

export type OpcoesMontagem = {
  /** false = preenchíveis saem vazias (impressão para escrever à mão). */
  valoresPreenchiveis?: boolean;
};

export function montarSalvo(
  relDef: RelatorioDef,
  linhas: readonly VeiculoExportavel[],
  valor: (chassi: string, colunaId: string) => ValorCelula,
  opcoes: OpcoesMontagem = {},
): RelatorioMontado {
  const comValor = opcoes.valoresPreenchiveis !== false;
  return montarRelatorio<VeiculoExportavel>(relDef, linhas, CATALOGO_ESTOQUE, (row, id) => (comValor ? valor(row.chassi, id) : null));
}

export function linhaMetaSalvo(relDef: RelatorioDef, total: number, agora = new Date()): string {
  const filtros = (relDef.filtros.extras ?? []).map((e) => `${e.rotulo}: ${e.valor}`);
  return [`Data: ${agora.toLocaleDateString("pt-BR")}`, ...(filtros.length ? filtros : ["Estoque inteiro"]), `Total de veículos: ${total}`].join("   |   ");
}

function nomeArquivo(nome: string, ext: string): string {
  const d = new Date();
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const slug = nome
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `${slug || "relatorio"}-${iso}.${ext}`;
}

function baixarBlob(blob: Blob, arquivo: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = arquivo;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function baixarXlsxSalvo(nome: string, relDef: RelatorioDef, montado: RelatorioMontado, total: number): Promise<string> {
  const { renderRelatorioXLSX } = await import("@/lib/export/relatorio/renderer-xlsx");
  const blob = await renderRelatorioXLSX(montado, { sheetName: "Relatório", titulo: relDef.nome, linhaMeta: linhaMetaSalvo(relDef, total) });
  const arq = nomeArquivo(nome, "xlsx");
  baixarBlob(blob, arq);
  return arq;
}

export async function baixarPdfSalvo(nome: string, relDef: RelatorioDef, montado: RelatorioMontado, total: number): Promise<string> {
  const { renderRelatorioPDF, pdfParaBlob } = await import("@/lib/export/relatorio/renderer-pdf");
  const doc = renderRelatorioPDF(montado, { titulo: relDef.nome, linhaMeta: linhaMetaSalvo(relDef, total), rodape: `Navesa Mesa — ${nome}` });
  const arq = nomeArquivo(nome, "pdf");
  baixarBlob(pdfParaBlob(doc), arq);
  return arq;
}

/** Abre o PDF numa aba nova já pedindo a impressão (A4 paisagem). */
export async function imprimirSalvo(
  nome: string,
  relDef: RelatorioDef,
  montado: RelatorioMontado,
  total: number,
  opcoes: { linhasEmBranco: number; alturaLinha?: number },
): Promise<boolean> {
  const { renderRelatorioPDF } = await import("@/lib/export/relatorio/renderer-pdf");
  const doc = renderRelatorioPDF(
    montado,
    { titulo: relDef.nome, linhaMeta: linhaMetaSalvo(relDef, total), rodape: `Navesa Mesa — ${nome}` },
    { linhasEmBranco: opcoes.linhasEmBranco, alturaLinha: opcoes.alturaLinha },
  );
  doc.autoPrint();
  const url = doc.output("bloburl");
  const w = window.open(String(url), "_blank");
  return w != null;
}
