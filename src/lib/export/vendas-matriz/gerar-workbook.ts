"use client";

/**
 * VENDAS USADOS MATRIZ — orquestrador final: monta as 8 abas (ExcelJS) e devolve o Blob
 * pronto pra download, seguindo o mesmo padrão de `analise-navesa.ts`.
 */

import ExcelJS from "exceljs";
import { nomesAbas, nomeMesExtenso, rotuloLojaExcel, tituloComLoja, type ColetarVendasMatrizInput } from "./tipos";
import { renderAbaDetalhe } from "./aba-detalhe";
import { renderAbaResumo } from "./aba-resumo";
import { renderAbaMargens, type CriterioMargens } from "./aba-margens";
import { COL } from "./colunas";
import { renderAbaMediaVendedorAtual } from "./aba-media-vendedor";
import { renderAbaPlayPlan } from "./aba-play-plan";
import { aplicarApresentacaoWorkbook } from "@/lib/export/vendas-matriz/apresentacao";
import { coletarVendasMatriz, type BaseVendasMatriz, type ColetarVendasMatrizResult } from "./coletar-dados";
import { COR_BANNER_N1_BG, COR_PROPRIO_BG, COR_REPASSE_BG } from "./estilo";
import { separarBlocosMargens } from "./blocos-margens";

// Paleta de banners das abas 4/5/6 — NÃO é "verde sempre = próprio, vermelho sempre
// = outras": cada aba usa um par diferente, confirmado contra o relatório original
// (22.png/24.png/25.png de referência):
// - Aba 4 MARGENS (3 blocos): navy = total geral; verde = estoque próprio; vermelho = outras lojas.
// - Aba 5 MARGENS VENDAS LOJISTAS (2 blocos): vermelho = outras lojas; navy = estoque próprio (sem verde).
// - Aba 6 MARGENS VENDAS CLIENTES (2 blocos): verde = estoque próprio; navy = outras lojas (sem vermelho).
const COR_BANNER_NAVY = COR_BANNER_N1_BG;
const COR_BANNER_VERDE = COR_PROPRIO_BG;
const COR_BANNER_VERMELHO = COR_REPASSE_BG;

export async function gerarVendasMatrizWorkbook(
  dados: ColetarVendasMatrizResult,
  input: ColetarVendasMatrizInput,
): Promise<Blob> {
  const { codEmpresa, mes, ano } = input;
  // Matriz: rótulo null = títulos e nomes de aba originais (arquivo idêntico ao de sempre).
  const rotulo = rotuloLojaExcel(codEmpresa, input.nomeLoja);
  const nomes = nomesAbas(mes, ano, rotulo);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Navesa Mesa";
  workbook.created = new Date();

  const linhasAba1 = dados.linhasMes;
  // Subconjuntos de TODOS os blocos (abas 2/4/5/6) vêm de `separarBlocosMargens` — a mesma
  // função que alimenta a aba Margens do painel. Aba 2 = só estoque próprio: exclui
  // repasse de outras lojas e origem desconhecida (não dá pra afirmar "é estoque próprio"
  // sem saber a origem).
  const blocos = separarBlocosMargens(linhasAba1, codEmpresa);
  const linhasAba2 = blocos.aba2;
  const nomeLojaPropria = dados.nomeLojaPropria;

  const ws1 = workbook.addWorksheet(nomes.aba1);
  renderAbaDetalhe(ws1, nomes.aba1, linhasAba1);

  const ws2 = workbook.addWorksheet(nomes.aba2);
  renderAbaDetalhe(ws2, nomes.aba2, linhasAba2);

  const ws3 = workbook.addWorksheet(nomes.aba3);
  renderAbaResumo(ws3, { nomeAba1: nomes.aba1, linhasAba1, nomeMes: nomeMesExtenso(mes), rotuloLoja: rotulo });

  // Critérios reutilizáveis: "origem é a loja própria" / "origem é outra loja conhecida"
  // (comparando pelo NOME da coluna C — a aba de detalhe não tem coluna de cod_empresa).
  const criteriosOrigemPropria: CriterioMargens[] = [{ col: COL.C_LOJA_ORIGEM, criterio: nomeLojaPropria }];
  const criteriosOrigemOutras: CriterioMargens[] = [
    { col: COL.C_LOJA_ORIGEM, criterio: `<>${nomeLojaPropria}` },
    { col: COL.C_LOJA_ORIGEM, criterio: "<>(origem desconhecida)" },
  ];
  const criterioLojistaSim: CriterioMargens = { col: COL.AF_LOJISTA, criterio: "SIM" };
  const criterioLojistaNao: CriterioMargens = { col: COL.AF_LOJISTA, criterio: "NÃO" };

  // RESSALVA @aria-architect (02/10/2026, ver tipos.ts/sync-vendas.ts): pra vendas
  // consignadas, custo_total_final/margem_pct do Oracle não representam lucro de estoque
  // de verdade (a revenda nunca foi dona do carro) — por isso TODO bloco de MARGEM (abas
  // 4/5/6, abaixo) exclui consignado=true explicitamente, tanto em JS (`linhas`, pro
  // cache do `result` de cada fórmula) quanto em Excel (critério NÃO na coluna AH, pro
  // SUMIFS/COUNTIFS de verdade recalcular do mesmo jeito se o Excel reabrir o arquivo).
  // Os blocos de CONTAGEM (aba RESUMO, aba-resumo.ts) NÃO usam este critério — lá,
  // consignado entra normalmente.
  const criterioNaoConsignado: CriterioMargens = { col: COL.AH_CONSIGNADO, criterio: "NÃO" };

  const linhasOrigemOutras = blocos.outras;

  // ─── Aba 4 "MARGENS" — 3 blocos sobre a aba 1 inteira (todas as origens), SEM consignado ───
  const linhasAba1SemConsignado = blocos.total;
  const linhasAba2SemConsignado = blocos.proprio;

  const ws4 = workbook.addWorksheet(nomes.aba4);
  renderAbaMargens(ws4, {
    nomeAbaFonte: nomes.aba1,
    totalLinhasFonte: linhasAba1.length,
    blocos: [
      {
        titulo: tituloComLoja("VENDIDO TOTAL NAVESA AEROPORTO", rotulo),
        nivel: 1,
        corBg: COR_BANNER_NAVY,
        linhas: linhasAba1SemConsignado,
        criterios: [criterioNaoConsignado],
      },
      {
        titulo: tituloComLoja("VENDIDO SOMENTE ESTOQUE NAVESA AEROPORTO", rotulo),
        nivel: 2,
        corBg: COR_BANNER_VERDE,
        linhas: linhasAba2SemConsignado,
        criterios: [...criteriosOrigemPropria, criterioNaoConsignado],
      },
      {
        titulo: "VENDIDO NAVESA - ESTOQUES OUTRAS LOJAS",
        nivel: 2,
        corBg: COR_BANNER_VERMELHO,
        linhas: linhasOrigemOutras,
        criterios: [...criteriosOrigemOutras, criterioNaoConsignado],
      },
    ],
  });

  // ─── Aba 5 "MARGENS VENDAS LOJISTAS" — 2 blocos, lojista=SIM sobre a aba 1 INTEIRA
  // (não o subconjunto de origem própria — diferente da versão anterior).
  //
  // NOTA IMPORTANTE: linhas com `lojista === null` (tipo de cliente desconhecido — nem PJ
  // confirmado nem PF confirmado) ficam de PROPÓSITO fora das abas 5 (LOJISTAS, filtro
  // `lojista === true`) e 6 (CLIENTES, filtro `lojista === false`) — elas não são nem uma
  // coisa nem outra, então não fazem parte de nenhum bloco de nenhuma das duas abas. Por
  // causa disso, a soma dos blocos da aba 5 + aba 6 pode NÃO bater com o total da aba 4
  // "VENDIDO TOTAL NAVESA AEROPORTO" (que soma a aba 1 inteira, incluindo `lojista=null`)
  // sempre que existirem vendas com `lojista=null` no período. Isso é esperado, não é bug
  // — essas linhas aparecem contabilizadas explicitamente no Bloco C ("NÃO INFORMADO") da
  // aba 3 RESUMO (ver aba-resumo.ts). ───
  const linhasLojistaOutras = blocos.lojistaOutras;
  const linhasLojistaPropria = blocos.lojistaPropria;

  const ws5 = workbook.addWorksheet(nomes.aba5);
  renderAbaMargens(ws5, {
    nomeAbaFonte: nomes.aba1,
    totalLinhasFonte: linhasAba1.length,
    blocos: [
      {
        titulo: "VENDIDO REPASSE OUTROS ESTOQUES",
        nivel: 2,
        corBg: COR_BANNER_VERMELHO,
        linhas: linhasLojistaOutras,
        criterios: [criterioLojistaSim, ...criteriosOrigemOutras, criterioNaoConsignado],
      },
      {
        // Navy aqui (não verde) — esta aba só usa vermelho (outras lojas) × navy
        // (estoque próprio), diferente da aba 4 que usa verde pra "estoque próprio".
        // Confirmado contra o relatório original (23.png de referência).
        titulo: "VENDIDO REPASSE ESTOQUE NAVESA",
        nivel: 2,
        corBg: COR_BANNER_NAVY,
        linhas: linhasLojistaPropria,
        criterios: [criterioLojistaSim, ...criteriosOrigemPropria, criterioNaoConsignado],
      },
    ],
  });

  // ─── Aba 6 "MARGENS VENDAS CLIENTES" — 2 blocos, lojista=NÃO sobre a aba 1 inteira.
  // Mesma nota da aba 5: `lojista=null` fica de fora daqui também, de propósito. ───
  const linhasClientePropria = blocos.clientePropria;
  const linhasClienteOutras = blocos.clienteOutras;

  const ws6 = workbook.addWorksheet(nomes.aba6);
  renderAbaMargens(ws6, {
    nomeAbaFonte: nomes.aba1,
    totalLinhasFonte: linhasAba1.length,
    blocos: [
      {
        titulo: "VENDIDO CLIENTE FINAL ESTOQUE NAVESA",
        nivel: 2,
        corBg: COR_BANNER_VERDE,
        linhas: linhasClientePropria,
        criterios: [criterioLojistaNao, ...criteriosOrigemPropria, criterioNaoConsignado],
      },
      {
        // Navy aqui (não vermelho) — esta aba só usa verde (estoque próprio) × navy
        // (outras lojas), diferente da aba 4 que usa vermelho pra "outras lojas".
        // Confirmado contra o relatório original (24.png de referência).
        titulo: "VENDIDO CLIENTE FINAL OUTROS ESTOQUES",
        nivel: 2,
        corBg: COR_BANNER_NAVY,
        linhas: linhasClienteOutras,
        criterios: [criterioLojistaNao, ...criteriosOrigemOutras, criterioNaoConsignado],
      },
    ],
  });

  const ws8 = workbook.addWorksheet(nomes.aba8);
  renderAbaMediaVendedorAtual(ws8, dados.anoAtual, dados.mesAtualIndex, dados.vendasAnoAtual);

  // Play Plan = tabela de prêmio da Matriz (transcrita do Excel da Matriz): só no relatório dela.
  if (rotulo == null) {
    const ws9 = workbook.addWorksheet(nomes.aba9);
    renderAbaPlayPlan(ws9);
  }

  aplicarApresentacaoWorkbook(workbook);
  return workbookParaBlob(workbook);
}

/**
 * Busca os dados, gera o workbook e dispara o download no browser — atalho pra tela.
 */
export async function baixarVendasMatrizWorkbook(input: ColetarVendasMatrizInput, base?: BaseVendasMatriz): Promise<void> {
  const dados = await coletarVendasMatriz(input, base);
  const blob = await gerarVendasMatrizWorkbook(dados, input);
  const url = URL.createObjectURL(blob);
  const fileName = nomeArquivoVendasMatriz(input);

  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Nome do arquivo: Matriz = slug da aba 1 ("vendas-usados-outubro-matriz.xlsx", como sempre);
 * outras lojas = "vendas-usados-{mes}-{loja}.xlsx".
 */
export function nomeArquivoVendasMatriz(input: ColetarVendasMatrizInput): string {
  const rotulo = rotuloLojaExcel(input.codEmpresa, input.nomeLoja);
  const base = rotulo == null ? nomesAbas(input.mes, input.ano).aba1 : `VENDAS USADOS ${nomeMesExtenso(input.mes)} ${rotulo}`;
  return `${slugArquivo(base)}.xlsx`;
}

function slugArquivo(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// ═══════════════════════════════════════════════════════════════════════════
// Blob (mesma conversão de analise-navesa.ts — ExcelJS devolve ArrayBuffer no
// browser e Buffer/Uint8Array em Node).
// ═══════════════════════════════════════════════════════════════════════════

async function workbookParaBlob(workbook: ExcelJS.Workbook): Promise<Blob> {
  const buf = await workbook.xlsx.writeBuffer();
  const bufUnknown: unknown = buf;
  const MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

  if (bufUnknown instanceof ArrayBuffer) {
    return new Blob([bufUnknown], { type: MIME });
  }
  if (bufUnknown instanceof Uint8Array) {
    const copy = new ArrayBuffer(bufUnknown.byteLength);
    new Uint8Array(copy).set(bufUnknown);
    return new Blob([copy], { type: MIME });
  }
  throw new Error("ExcelJS writeBuffer não retornou ArrayBuffer/Uint8Array");
}
