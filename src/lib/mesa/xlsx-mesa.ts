/**
 * XLSX do "Relatório da mesa" (arquitetura §2).
 *
 * Reaproveita o gerador do Relatório customizado: `montarRelatorio` (motor
 * genérico) + `montarWorkbookRelatorio` (mesmo layout: título, meta, cabeçalho
 * congelado, zebra, filtro). Depois DECORA o workbook com o que é da mesa:
 *  - Mínimo / Compre por (e Observação) amarelos, editáveis, com validação;
 *  - ID de linha e Chassi em colunas ocultas (a identidade anda com a linha);
 *  - aba `_mesa` veryHidden com a rodada e a tabela id → placa → chassi;
 *  - `workbook.keywords = "mesa:<uuid>"` e "Rodada R014" na linha de meta;
 *  - proteção leve (sem senha): ordenar e filtrar liberados, reexibir coluna não.
 *
 * Puro (sem I/O): gera a partir do SNAPSHOT (`ItemRodada`), então "Baixar de
 * novo" produz o mesmo arquivo da geração. Sem linhas TOTAIS/MÉDIA (o parser
 * leria como carro) e sem rodapé de texto (ordenar o arrastaria para o meio).
 */

// Só tipos do ExcelJS aqui: o renderer (que carrega o exceljs) entra via import()
// na hora de gerar, pra constantes/`construirDefMesa` não puxarem o exceljs pro
// bundle das telas da Mesa.
import type ExcelJS from "exceljs";
import { fmtAno, getColuna, type ColunaKey } from "@/lib/export/colunas-estoque";
import { montarRelatorio } from "@/lib/export/relatorio/motor";
import {
  RELATORIO_DEF_VERSION,
  type ColunaDef,
  type ColunaSaida,
  type RelatorioDef,
} from "@/lib/export/relatorio/tipos";
import { LIMITES_MESA } from "@/lib/mesa/limites";
import { rotuloRodada, type CabecalhoRodada, type ItemRodada } from "@/lib/mesa/tipos";

/** Versão do layout do arquivo (`mesa_rodada.formato_arquivo`). */
export const FORMATO_ARQUIVO_MESA = 1;

export const ABA_DADOS_MESA = "Mesa";
export const ABA_OCULTA_MESA = "_mesa";
export const PREFIXO_KEYWORDS_MESA = "mesa:";

/** Rótulos do cabeçalho que o parser procura (sem acento e sem caixa). */
export const ROTULOS_MESA = {
  id: "ID",
  chassi: "Chassi",
  placa: "Placa",
  minimo: "Mínimo (R$)",
  compre: "Compre por (R$)",
  /** Placa repetida à direita de Compre por: denuncia ordenação de só parte das colunas. */
  placaConferencia: "Placa (conferência)",
  observacao: "Observação",
} as const;

const COR = {
  editavelBg: "FFFFFBEB",
  editavelHeaderBg: "FFFDE68A",
  editavelBorda: "FFB45309",
} as const;

const FMT_REAIS = '"R$ "#,##0';
/** Aplicado por formatação condicional só quando o valor tem centavos. */
const FMT_REAIS_CENTAVOS = '"R$ "#,##0.00';

/** Rótulo do catálogo do estoque (mesmo texto do Relatório customizado). */
function rotulo(key: ColunaKey): string {
  return getColuna(key)?.label ?? key;
}

type ColunaMesa = ColunaDef<ItemRodada>;

function col(
  key: string,
  label: string,
  formato: ColunaMesa["formato"],
  getValor: ColunaMesa["getValor"],
): ColunaMesa {
  return { key, label, formato, agregacao: "nenhuma", getValor };
}

/** Colunas fixas, na ordem da arquitetura §2.2 (ID e Chassi ficam ocultas). */
const COLUNAS_FIXAS: readonly ColunaMesa[] = [
  col("mesa_id", ROTULOS_MESA.id, "texto", (i) => i.id),
  col("mesa_chassi", ROTULOS_MESA.chassi, "texto", (i) => i.chassi),
  col("placa", rotulo("placa"), "texto", (i) => i.placa),
  col("modelo", rotulo("modelo"), "texto", (i) => i.modelo),
  col("ano", rotulo("ano"), "texto", (i) => fmtAno(i.ano_fabricacao, i.ano_modelo)),
  col("km", rotulo("km"), "km", (i) => i.km),
  col("dias_patio", rotulo("dias_patio"), "numero", (i) => i.dias_patio),
  col("custo_real", rotulo("custo_real"), "moeda", (i) => i.custo_real),
  col("valoriza", rotulo("valoriza"), "moeda", (i) => i.valoriza),
];

/** Coluna de controle visível, logo depois de Compre por (QA M5). */
const COLUNA_PLACA_CONFERENCIA: ColunaMesa = col(
  "mesa_placa_conferencia",
  ROTULOS_MESA.placaConferencia,
  "texto",
  (i) => i.placa,
);

/**
 * Extras opcionais (só leitura), entre Valoriza e Mínimo. Só entram campos que
 * o snapshot guarda: "Baixar de novo" precisa reproduzir o arquivo sem o estoque.
 */
export const COLUNAS_EXTRAS_MESA: readonly ColunaMesa[] = [
  col("loja", rotulo("loja"), "texto", (i) => i.loja_nome),
  col("patio", rotulo("patio"), "texto", (i) => i.patio?.trim() || null),
  col("marca", rotulo("marca"), "texto", (i) => i.marca),
  col("cor_externa", rotulo("cor_externa"), "texto", (i) => i.cor),
  col("valor_aquisicao", rotulo("valor_aquisicao"), "moeda", (i) => i.custo_entrada),
  col("fipe", rotulo("fipe"), "moeda", (i) => i.fipe),
  col("preco_venda", rotulo("preco_venda"), "moeda", (i) => i.preco_venda),
];

export type ExtraMesaKey = (typeof COLUNAS_EXTRAS_MESA)[number]["key"];

/** Catálogo da mesa para o motor genérico (key → getter sobre o snapshot). */
export const CATALOGO_MESA: ReadonlyMap<string, ColunaMesa> = new Map(
  [...COLUNAS_FIXAS, ...COLUNAS_EXTRAS_MESA, COLUNA_PLACA_CONFERENCIA].map((c) => [c.key, c]),
);

/** Rótulos das colunas fixas visíveis (para o modal). */
export const ROTULOS_FIXOS_VISIVEIS: readonly string[] = [
  ...COLUNAS_FIXAS.filter((c) => c.key !== "mesa_id" && c.key !== "mesa_chassi").map((c) => c.label),
  ROTULOS_MESA.minimo,
  ROTULOS_MESA.compre,
  ROTULOS_MESA.placaConferencia,
];

export type OpcoesDefMesa = {
  extras?: readonly string[];
  incluirObservacao?: boolean;
};

/** `RelatorioDef` da mesa (vai gravado em `mesa_rodada.relatorio_def`). */
export function construirDefMesa(opcoes: OpcoesDefMesa = {}): RelatorioDef {
  const extrasSel = new Set(opcoes.extras ?? []);
  const colunas: ColunaSaida[] = [
    ...COLUNAS_FIXAS.map((c): ColunaSaida => ({ tipo: "catalogo", key: c.key })),
    ...COLUNAS_EXTRAS_MESA.filter((c) => extrasSel.has(c.key)).map(
      (c): ColunaSaida => ({ tipo: "catalogo", key: c.key }),
    ),
    { tipo: "branco", label: ROTULOS_MESA.minimo, corFundo: COR.editavelBg },
    { tipo: "branco", label: ROTULOS_MESA.compre, corFundo: COR.editavelBg },
    { tipo: "catalogo", key: COLUNA_PLACA_CONFERENCIA.key },
    ...(opcoes.incluirObservacao
      ? [{ tipo: "branco", label: ROTULOS_MESA.observacao, corFundo: COR.editavelBg } as ColunaSaida]
      : []),
  ];
  return {
    schemaVersion: RELATORIO_DEF_VERSION,
    id: "mesa",
    nome: "NAVESA — RELATÓRIO DA MESA",
    fonte: "estoque",
    filtros: { loja: null },
    colunas,
    totais: { incluirTotais: false, incluirMedia: false },
    saida: "xlsx",
  };
}

/** Data/hora de Brasília, independente do fuso da máquina. */
function dataHoraBR(iso: string): { data: string; hora: string } {
  const d = new Date(iso);
  const data = d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  const hora = d.toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
  return { data, hora };
}

/** "2026-12-09" em Brasília. */
function diaISO(iso: string): string {
  const [d, m, a] = dataHoraBR(iso).data.split("/");
  return `${a}-${m}-${d}`;
}

/** `mesa-2026-12-09-R014.xlsx` (data da geração, não do download). */
export function nomeArquivoMesa(cab: Pick<CabecalhoRodada, "numero" | "criado_em">): string {
  return `mesa-${diaISO(cab.criado_em)}-${rotuloRodada(cab.numero)}.xlsx`;
}

function linhaMeta(cab: CabecalhoRodada, total: number): string {
  const { data, hora } = dataHoraBR(cab.criado_em);
  const f = cab.filtros;
  const filtros = [
    `Loja: ${f?.loja?.trim() || "TODAS"}`,
    ...(f?.patio ? [`Pátio: ${f.patio}`] : []),
    ...(f?.extras ?? []).map((e) => `${e.rotulo}: ${e.valor}`),
  ];
  return [
    `Rodada ${rotuloRodada(cab.numero)} · gerada ${data} ${hora}`,
    ...filtros,
    `${total} veículos`,
    "Preencha só as colunas amarelas · pode ordenar e filtrar · não altere as colunas ocultas",
  ].join("   |   ");
}

function bordaEditavel(): Partial<ExcelJS.Borders> {
  const lado: Partial<ExcelJS.Border> = { style: "medium", color: { argb: COR.editavelBorda } };
  const fino: Partial<ExcelJS.Border> = { style: "thin", color: { argb: COR.editavelBorda } };
  return { left: lado, right: lado, top: fino, bottom: fino };
}

/**
 * Monta o workbook da rodada. `def` vem da geração (ou de
 * `mesa_rodada.relatorio_def` no "Baixar de novo"); `itens` em qualquer ordem
 * (saem pela `ordem` do snapshot).
 */
export async function montarWorkbookMesa(
  cab: CabecalhoRodada,
  def: RelatorioDef,
  itens: readonly ItemRodada[],
): Promise<ExcelJS.Workbook> {
  const ordenados = [...itens].sort((a, b) => a.ordem - b.ordem);
  const montado = montarRelatorio<ItemRodada>(def, ordenados, CATALOGO_MESA);
  const titulo = `${def.nome} · RODADA ${rotuloRodada(cab.numero)}`;
  const { montarWorkbookRelatorio } = await import("@/lib/export/relatorio/renderer-xlsx");
  const wb = montarWorkbookRelatorio(montado, {
    sheetName: ABA_DADOS_MESA,
    titulo,
    linhaMeta: linhaMeta(cab, ordenados.length),
  });
  wb.keywords = `${PREFIXO_KEYWORDS_MESA}${cab.id}`;
  wb.title = titulo;

  const ws = wb.getWorksheet(ABA_DADOS_MESA);
  if (!ws) throw new Error("Aba de dados da mesa não foi criada");

  const idx = (pred: (c: (typeof montado.colunas)[number]) => boolean) =>
    montado.colunas.findIndex(pred) + 1;
  const colId = idx((c) => c.key === "mesa_id");
  const colChassi = idx((c) => c.key === "mesa_chassi");
  const colMin = idx((c) => c.branco && c.label === ROTULOS_MESA.minimo);
  const colCompre = idx((c) => c.branco && c.label === ROTULOS_MESA.compre);
  const colObs = idx((c) => c.branco && c.label === ROTULOS_MESA.observacao);

  ws.getColumn(colId).hidden = true;
  ws.getColumn(colChassi).hidden = true;

  const primeira = 4;
  const ultima = primeira + ordenados.length - 1;
  const totalCols = montado.colunas.length;

  // Dados desbloqueados (senão o Excel recusa ordenar com a planilha protegida).
  for (let r = primeira; r <= ultima; r++) {
    const row = ws.getRow(r);
    for (let c = 1; c <= totalCols; c++) row.getCell(c).protection = { locked: false };
  }

  for (const c of [colMin, colCompre]) {
    ws.getColumn(c).width = 16;
    const h = ws.getRow(3).getCell(c);
    h.fill = { type: "pattern", pattern: "solid", fgColor: { argb: COR.editavelHeaderBg } };
    h.border = bordaEditavel();
    for (let r = primeira; r <= ultima; r++) {
      const cell = ws.getRow(r).getCell(c);
      cell.numFmt = FMT_REAIS;
      cell.border = bordaEditavel();
      cell.alignment = { horizontal: "right", vertical: "middle", indent: 1 };
      cell.dataValidation = {
        type: "decimal",
        operator: "between",
        allowBlank: true,
        formulae: [0, LIMITES_MESA.valorMaximoExcel],
        showInputMessage: true,
        promptTitle: "Valor em reais",
        prompt: "Só números (ex.: 45000). Centavos aparecem se digitados. Vazio = sem decisão.",
        showErrorMessage: true,
        errorStyle: "stop",
        errorTitle: "Valor inválido",
        error: "Digite o valor em reais, só números (ex.: 45000)",
      };
    }
  }

  // Centavos visíveis só quando existem: 45000 → "R$ 45.000"; 45000,5 → "R$ 45.000,50".
  if (ultima >= primeira) {
    for (const [i, c] of [colMin, colCompre].entries()) {
      const letra = ws.getColumn(c).letter;
      ws.addConditionalFormatting({
        ref: `${letra}${primeira}:${letra}${ultima}`,
        rules: [
          {
            type: "expression",
            priority: i + 1,
            formulae: [`AND(ISNUMBER(${letra}${primeira}),MOD(${letra}${primeira},1)<>0)`],
            style: { numFmt: FMT_REAIS_CENTAVOS },
          },
        ],
      });
    }
  }

  if (colObs > 0) {
    ws.getColumn(colObs).width = 40;
    const h = ws.getRow(3).getCell(colObs);
    h.fill = { type: "pattern", pattern: "solid", fgColor: { argb: COR.editavelHeaderBg } };
    h.border = bordaEditavel();
    for (let r = primeira; r <= ultima; r++) {
      const cell = ws.getRow(r).getCell(colObs);
      cell.border = bordaEditavel();
      cell.alignment = { horizontal: "left", vertical: "middle", indent: 1, wrapText: true };
      cell.dataValidation = {
        type: "textLength",
        operator: "lessThanOrEqual",
        allowBlank: true,
        formulae: [LIMITES_MESA.observacaoMaxChars],
        showErrorMessage: true,
        errorTitle: "Texto longo demais",
        error: `Até ${LIMITES_MESA.observacaoMaxChars} caracteres.`,
      };
    }
  }

  // Proteção leve, sem senha (arquitetura §2.3): título, meta e cabeçalho travados.
  await ws.protect("", {
    selectLockedCells: true,
    selectUnlockedCells: true,
    sort: true,
    autoFilter: true,
    formatColumns: false,
    formatRows: false,
    insertColumns: false,
    deleteColumns: false,
  });

  // Aba oculta: identidade da rodada + tabela id → placa → chassi.
  const oculta = wb.addWorksheet(ABA_OCULTA_MESA);
  oculta.state = "veryHidden";
  oculta.addRow(["rodada_id", cab.id]);
  oculta.addRow(["numero", cab.numero]);
  oculta.addRow(["gerada_em", cab.criado_em]);
  oculta.addRow(["formato", FORMATO_ARQUIVO_MESA]);
  oculta.addRow([]);
  oculta.addRow(["id", "placa", "chassi"]);
  for (const i of ordenados) oculta.addRow([i.id, i.placa, i.chassi]);

  return wb;
}

/** Gera o Blob do XLSX (browser). */
export async function gerarXlsxMesa(
  cab: CabecalhoRodada,
  def: RelatorioDef,
  itens: readonly ItemRodada[],
): Promise<Blob> {
  const wb = await montarWorkbookMesa(cab, def, itens);
  const { blobXlsx } = await import("@/lib/export/relatorio/renderer-xlsx");
  return blobXlsx(await wb.xlsx.writeBuffer());
}

/** Dispara o download no browser. */
export function baixarBlob(blob: Blob, nome: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
