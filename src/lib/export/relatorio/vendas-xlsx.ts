/**
 * Geração do XLSX do relatório customizado de vendas (separado de `vendas.ts` pra o
 * ExcelJS só ser carregado quando o Marcos clica em Exportar).
 */

import { montarRelatorio } from "@/lib/export/relatorio/motor";
import { renderRelatorioXLSX } from "@/lib/export/relatorio/renderer-xlsx";
import { validarFonteImplementada } from "@/lib/export/relatorio/registry";
import type { RelatorioDef } from "@/lib/export/relatorio/tipos";
import { CATALOGO_VENDAS, montarMetaVendas, type LinhaRelatorioVendas } from "@/lib/export/relatorio/vendas";

export function gerarRelatorioVendas(def: RelatorioDef, linhas: readonly LinhaRelatorioVendas[]): Promise<Blob> {
  validarFonteImplementada(def.fonte);
  const montado = montarRelatorio<LinhaRelatorioVendas>(def, linhas, CATALOGO_VENDAS);
  return renderRelatorioXLSX(montado, montarMetaVendas(def, linhas.length));
}

/** `vendas-<loja>-<de>-a-<ate>.xlsx` (loja em minúsculas, sem acento, com hífens). */
export function nomeArquivoVendas(nomeLoja: string, de: string, ate: string): string {
  const slug =
    nomeLoja
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "loja";
  return `vendas-${slug}-${de}-a-${ate}.xlsx`;
}

/** Gera e baixa (browser). */
export async function baixarRelatorioVendas(def: RelatorioDef, linhas: readonly LinhaRelatorioVendas[], fileName: string): Promise<void> {
  const blob = await gerarRelatorioVendas(def, linhas);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
