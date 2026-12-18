/**
 * LIGAÇÃO DA FONTE ESTOQUE AO MOTOR GENÉRICO (Fatia A)
 *
 * Reproduz o "Relatório de Estoque Customizado" atual através do novo motor
 * config-driven: constrói um `RelatorioDef` de fonte estoque a partir da seleção
 * do modal, monta via `montarRelatorio` (catálogo do estoque) e renderiza o XLSX.
 * O resultado é equivalente ao export de hoje + as novas linhas TOTAIS/MÉDIA.
 */

import {
  CATALOGO_ESTOQUE,
  COLUNAS_ESTOQUE,
  getColuna,
  semColunasRestritas,
  type ColunaKey,
  type VeiculoExportavel,
} from "@/lib/export/colunas-estoque";
import { montarRelatorio } from "@/lib/export/relatorio/motor";
import { renderRelatorioXLSX, type RenderMetaXLSX } from "@/lib/export/relatorio/renderer-xlsx";
import { validarFonteImplementada } from "@/lib/export/relatorio/registry";
import {
  RELATORIO_DEF_VERSION,
  type ColunaSaida,
  type FiltroExtraRelatorio,
  type RelatorioDef,
} from "@/lib/export/relatorio/tipos";

const BRANCO_BG = "FFFFFBEB";

export type ConstruirDefEstoqueOpcoes = {
  /** Keys escolhidas (qualquer ordem; reordenadas pra ordem canônica do catálogo). */
  colunas: ColunaKey[];
  /**
   * Colunas em branco adicionais (rótulos pt-BR), na ORDEM em que devem
   * aparecer no XLSX — sempre DEPOIS das colunas de dado. Substitui os antigos
   * `incluirObservacoes`/`incluirAnotacoes` (2 checkboxes fixos): agora o
   * modal deixa o Marcos nomear/adicionar quantas quiser (até 15).
   */
  colunasBranco?: string[];
  /**
   * Ordem EXPLÍCITA das colunas de saída (dado + branco), como tokens
   * "col:<key>" (coluna de catálogo) ou "branco:<índice>" (índice 0-based
   * dentro de `colunasBranco`). Vem da seção "Ordem de exportação" do modal,
   * já traduzida por `resolverOrdemParaExportacao`
   * (`ordem-colunas-estoque.ts`). Token que não resolve (key fora de
   * `colunas`, índice fora de `colunasBranco`) é ignorado. Omitido/vazio →
   * comportamento de sempre (ver abaixo).
   */
  ordem?: readonly string[];
  filtroLoja?: string;
  /**
   * Nome do pátio filtrado (campo `veiculos.patio`). Opcional: o site não passa
   * (a linha de meta continua "Loja: …"); o cérebro passa quando o pedido é
   * por pátio, e a linha de meta mostra "Pátio: …".
   */
  filtroPatio?: string;
  /**
   * Demais filtros aplicados (marca, dias parado…), na ordem da linha de meta, depois de
   * Loja/Pátio. Opcional e aditivo: o site não passa; sem ele a meta sai idêntica à de sempre.
   */
  filtrosExtras?: readonly FiltroExtraRelatorio[];
  /**
   * Libera as colunas só de admin (`somenteAdmin`, ex.: RENAVAM). Default false: sem ele a coluna
   * restrita é descartada aqui mesmo — o cérebro, que usa este gerador, nunca passa.
   */
  permitirSomenteAdmin?: boolean;
  /** Default true — linhas de agregação no rodapé. */
  incluirTotais?: boolean;
  incluirMedia?: boolean;
};

const PREFIXO_COLUNA_ORDEM = "col:";
const PREFIXO_BRANCO_ORDEM = "branco:";

/**
 * Constrói o `RelatorioDef` serializável de estoque a partir da seleção do modal.
 *
 * Sem `ordem`: as colunas do catálogo saem na ORDEM CANÔNICA do catálogo (não
 * na ordem de clique), seguidas das brancas na ordem recebida — comportamento
 * de sempre, preservado pra quem ainda não passa `ordem` (ex. chamadas
 * antigas/testes de não-regressão).
 *
 * Com `ordem`: a sequência final de colunas é EXATAMENTE a dos tokens, na
 * ordem dada — é essa ordem que aparece na seção "Ordem de exportação" do
 * modal, e tem que bater célula a célula com o XLSX gerado.
 */
export function construirDefEstoque(opcoes: ConstruirDefEstoqueOpcoes): RelatorioDef {
  const escolhidas = new Set(semColunasRestritas(opcoes.colunas, opcoes.permitirSomenteAdmin === true));
  const labelsBranco = opcoes.colunasBranco ?? [];

  const colunasSaida: ColunaSaida[] =
    opcoes.ordem && opcoes.ordem.length > 0
      ? opcoes.ordem.flatMap((token): ColunaSaida[] => {
          if (token.startsWith(PREFIXO_COLUNA_ORDEM)) {
            const key = token.slice(PREFIXO_COLUNA_ORDEM.length) as ColunaKey;
            return escolhidas.has(key) && getColuna(key) ? [{ tipo: "catalogo", key }] : [];
          }
          if (token.startsWith(PREFIXO_BRANCO_ORDEM)) {
            const idx = Number(token.slice(PREFIXO_BRANCO_ORDEM.length));
            const label = labelsBranco[idx];
            return label != null ? [{ tipo: "branco", label, corFundo: BRANCO_BG }] : [];
          }
          return [];
        })
      : [
          ...COLUNAS_ESTOQUE.filter((c) => escolhidas.has(c.key)).map(
            (c): ColunaSaida => ({ tipo: "catalogo", key: c.key }),
          ),
          ...labelsBranco.map((label): ColunaSaida => ({ tipo: "branco", label, corFundo: BRANCO_BG })),
        ];

  return {
    schemaVersion: RELATORIO_DEF_VERSION,
    id: "estoque-customizado",
    nome: "NAVESA — RELATÓRIO DE ESTOQUE CUSTOMIZADO",
    fonte: "estoque",
    filtros: {
      loja: opcoes.filtroLoja ?? null,
      ...(opcoes.filtroPatio?.trim() ? { patio: opcoes.filtroPatio.trim() } : {}),
      ...(opcoes.filtrosExtras?.length ? { extras: [...opcoes.filtrosExtras] } : {}),
    },
    colunas: colunasSaida,
    totais: {
      incluirTotais: opcoes.incluirTotais ?? true,
      incluirMedia: opcoes.incluirMedia ?? true,
    },
    saida: "xlsx",
  };
}

function fmtDataBR(): string {
  return new Date().toLocaleDateString("pt-BR");
}

/**
 * Sem pátio: "Data | Loja: X (ou TODAS) | Total" — formato de sempre do site.
 * Com pátio: o pátio substitui o "Loja: TODAS"; com loja E pátio, mostra os dois.
 * Filtros extras (só o cérebro passa) vêm depois, ex. "Pátio: AEROPORTO | Marca: Ford Autos".
 */
function montarMeta(def: RelatorioDef, total: number): RenderMetaXLSX {
  const loja = def.filtros.loja?.trim() || "";
  const patio = def.filtros.patio?.trim() || "";
  const filtros = [
    ...(loja || !patio ? [`Loja: ${loja || "TODAS"}`] : []),
    ...(patio ? [`Pátio: ${patio}`] : []),
    ...(def.filtros.extras ?? []).map((e) => `${e.rotulo}: ${e.valor}`),
  ];
  return {
    sheetName: "Estoque",
    titulo: def.nome,
    linhaMeta: [`Data: ${fmtDataBR()}`, ...filtros, `Total de veículos: ${total}`].join("   |   "),
  };
}

/** Gera o XLSX do relatório de estoque a partir de um `RelatorioDef`. */
export async function gerarRelatorioEstoque(
  def: RelatorioDef,
  veiculos: VeiculoExportavel[],
): Promise<Blob> {
  validarFonteImplementada(def.fonte);
  const montado = montarRelatorio<VeiculoExportavel>(def, veiculos, CATALOGO_ESTOQUE);
  return renderRelatorioXLSX(montado, montarMeta(def, veiculos.length));
}

function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Gera e baixa (browser) o XLSX do relatório de estoque. */
export async function baixarRelatorioEstoque(
  def: RelatorioDef,
  veiculos: VeiculoExportavel[],
): Promise<void> {
  const blob = await gerarRelatorioEstoque(def, veiculos);
  const url = URL.createObjectURL(blob);
  const fileName = `relatorio-estoque-customizado-${todayISO()}.xlsx`;
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
