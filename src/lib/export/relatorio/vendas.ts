/**
 * FONTE "VENDAS" DO MOTOR GENÉRICO — Relatório customizado de vendas.
 *
 * Painel Vendas Usados (aba Vendas): o Marcos escolhe período De/Até (livre, pode
 * atravessar meses), loja (ou todas), consignados sim/não e as colunas; sai o XLSX no
 * mesmo modelo visual do Estoque (`renderRelatorioXLSX`).
 *
 * As linhas saem da MESMA base do painel (`BaseVendasMatriz`, vendas do grupo via RLS
 * do usuário logado) e do MESMO mapeamento (`mapearLinha`); os valores usam as regras
 * já existentes: custo de entrada / margem gerencial / %FIPE / % margem de
 * `derivadosVenda`, PF/PJ/AA de `classificarComprador`, vendedor de `rotuloVendedor`.
 * Sem RENAVAM nem CPF/CNPJ.
 */

import { isLojaIgnorada } from "@/lib/config/lojas-ignoradas";
import type { VendaParsed } from "@/lib/parsers/tipos-nbs";
import { contarComprasPorClienteNoAno, mapearLinha, type BaseVendasMatriz } from "@/lib/export/vendas-matriz/coletar-dados";
import { chaveVendedor, derivadosVenda, rotuloVendedor, totaisFiltro } from "@/lib/export/vendas-matriz/filtrar-vendas";
import { somaCampo } from "@/lib/export/vendas-matriz/aba-margens";
import { classificarComprador, type CompradorChave } from "@/lib/export/vendas-matriz/resumir-painel";
import type { LinhaVendaMatriz } from "@/lib/export/vendas-matriz/tipos";
import { montarRelatorio, type LinhaAgregacao, type RelatorioMontado } from "@/lib/export/relatorio/motor";
import type { RenderMetaXLSX } from "@/lib/export/relatorio/renderer-xlsx";
import { RELATORIO_DEF_VERSION, type ColunaDef, type ColunaSaida, type RelatorioDef, type ValorColuna } from "@/lib/export/relatorio/tipos";
import { hojeLocal } from "@/lib/utils/data-local";

// ═══════════════════════════════════════════════════════════════════════════
// Linha do relatório
// ═══════════════════════════════════════════════════════════════════════════

/** Linha do painel + o que só o relatório usa (loja da venda e financeira). */
export type LinhaRelatorioVendas = LinhaVendaMatriz & {
  codEmpresaVenda: number;
  lojaVendaNome: string;
  financeira: string | null;
};

// ═══════════════════════════════════════════════════════════════════════════
// Período no calendário de Brasília (America/Sao_Paulo via `hojeLocal`, a mesma função da
// coluna de data — sem offset fixo, então vale também pra vendas antigas com horário de verão)
// ═══════════════════════════════════════════════════════════════════════════

const RE_ISO = /^\d{4}-\d{2}-\d{2}$/;

/** De/Até no formato "YYYY-MM-DD", com De <= Até. */
export function periodoValido(de: string, ate: string): boolean {
  return RE_ISO.test(de) && RE_ISO.test(ate) && de <= ate;
}

/** Padrão do modal: o mês aberto no painel, do dia 1 ao último dia (ou até hoje, se o mês está correndo). */
export function periodoPadrao(mes: number, ano: number, hojeISO: string = hojeLocal()): { de: string; ate: string } {
  const mm = String(mes).padStart(2, "0");
  const de = `${ano}-${mm}-01`;
  const fimMes = `${ano}-${mm}-${String(new Date(Date.UTC(ano, mes, 0)).getUTCDate()).padStart(2, "0")}`;
  return { de, ate: hojeISO >= de && hojeISO < fimMes ? hojeISO : fimMes };
}

export type FiltroPeriodoVendas = {
  de: string;
  ate: string;
  /** `null` = todas as lojas (menos as ignoradas). */
  codEmpresa: number | null;
  incluirConsignados: boolean;
};

/** Vendas do período (bordas inclusivas no dia de Brasília), da loja escolhida. Puro. */
export function filtrarVendasPeriodo(vendas: readonly VendaParsed[], f: FiltroPeriodoVendas): VendaParsed[] {
  if (!periodoValido(f.de, f.ate)) return [];
  return vendas.filter((v) => {
    if (v.data_venda == null) return false;
    const dia = hojeLocal(v.data_venda);
    if (dia < f.de || dia > f.ate) return false;
    if (f.codEmpresa == null ? isLojaIgnorada(v.cod_empresa) : v.cod_empresa !== f.codEmpresa) return false;
    return f.incluirConsignados || !v.consignado;
  });
}

/**
 * Linhas do relatório a partir da base já carregada pelo painel. Sem I/O: a loja de
 * origem (que exige outra consulta) não é coluna deste relatório. Ordem: data da venda
 * (mais antiga primeiro), desempate por placa.
 */
export function montarLinhasRelatorioVendas(
  base: BaseVendasMatriz,
  f: FiltroPeriodoVendas,
  nomeLoja: (cod: number) => string,
): LinhaRelatorioVendas[] {
  const vendas = filtrarVendasPeriodo(base.todasVendas, f);
  const comprasPorCliente = contarComprasPorClienteNoAno(base.todasVendas, Number(f.ate.slice(0, 4)));
  const semOrigem = new Map<string, number>();
  return vendas
    .map((v) => ({
      ...mapearLinha(v, base.custosPorPlaca, base.fipePorChassi, semOrigem, base.nomePorCodEmpresa, comprasPorCliente),
      codEmpresaVenda: v.cod_empresa,
      lojaVendaNome: nomeLoja(v.cod_empresa),
      financeira: v.financeira?.trim() || null,
    }))
    .sort((a, b) => (a.dataVenda?.getTime() ?? 0) - (b.dataVenda?.getTime() ?? 0) || a.placa.localeCompare(b.placa, "pt-BR"));
}

// ═══════════════════════════════════════════════════════════════════════════
// Catálogo de colunas
// ═══════════════════════════════════════════════════════════════════════════

export type GrupoColunaVendas = "carro" | "venda" | "valores";

export const GRUPOS_VENDAS: readonly GrupoColunaVendas[] = ["carro", "venda", "valores"];

export const GRUPO_VENDAS_LABEL: Record<GrupoColunaVendas, string> = {
  carro: "Dados do carro",
  venda: "Venda e cliente",
  valores: "Valores",
};

export type ColunaVendas = ColunaDef<LinhaRelatorioVendas> & { grupo: GrupoColunaVendas };

/** Dia do calendário de Brasília como data do Excel (meia-noite UTC daquele dia). */
export function diaBrasiliaComoData(d: Date | null): Date | null {
  if (!d) return null;
  const iso = hojeLocal(d);
  return new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))));
}

/** "2026-12-01" → "01/12/2026". */
export function isoParaBR(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

function simNao(b: boolean | null): string | null {
  return b == null ? null : b ? "Sim" : "Não";
}

const ROTULO_TIPO: Record<CompradorChave, string> = {
  pf: "PF",
  pj: "PJ",
  autoAvaliar: "AA (leilão)",
  naoInformado: "Não informado",
};

const pct = (f: number | null): number | null => (f == null ? null : f * 100);

export const COLUNAS_VENDAS: readonly ColunaVendas[] = [
  // ─── Dados do carro ───
  { grupo: "carro", key: "data_venda", label: "Data da venda", formato: "data", agregacao: "nenhuma", getValor: (l) => diaBrasiliaComoData(l.dataVenda) },
  { grupo: "carro", key: "placa", label: "Placa", formato: "texto", agregacao: "nenhuma", getValor: (l) => l.placa || null },
  { grupo: "carro", key: "modelo", label: "Modelo", formato: "texto", agregacao: "nenhuma", getValor: (l) => l.descricaoVeiculo || null },
  { grupo: "carro", key: "marca", label: "Marca", formato: "texto", agregacao: "nenhuma", getValor: (l) => l.marca },
  { grupo: "carro", key: "ano", label: "Ano fab/mod", formato: "ano", agregacao: "nenhuma", getValor: (l) => l.anoModelo || null },
  { grupo: "carro", key: "cor", label: "Cor", formato: "texto", agregacao: "nenhuma", getValor: (l) => l.cor },
  { grupo: "carro", key: "km", label: "KM", formato: "km", agregacao: "media", getValor: (l) => l.km },
  { grupo: "carro", key: "chassi", label: "Chassi", formato: "texto", agregacao: "nenhuma", getValor: (l) => l.chassi || null },
  { grupo: "carro", key: "loja", label: "Loja", formato: "texto", agregacao: "nenhuma", getValor: (l) => l.lojaVendaNome },
  { grupo: "carro", key: "dias_estoque", label: "Dias em estoque", formato: "numero", agregacao: "media", getValor: (l) => l.diasEstoque },
  { grupo: "carro", key: "consignado", label: "Consignado", formato: "texto", agregacao: "nenhuma", getValor: (l) => simNao(l.consignado) },
  // ─── Venda e cliente ───
  { grupo: "venda", key: "vendedor", label: "Vendedor", formato: "texto", agregacao: "nenhuma", getValor: (l) => rotuloVendedor(chaveVendedor(l)) },
  { grupo: "venda", key: "cliente", label: "Cliente", formato: "texto", agregacao: "nenhuma", getValor: (l) => l.clienteNome || null },
  { grupo: "venda", key: "tipo_cliente", label: "Tipo (PF/PJ/AA)", formato: "texto", agregacao: "nenhuma", getValor: (l) => ROTULO_TIPO[classificarComprador(l)] },
  { grupo: "venda", key: "financiado", label: "Financiado", formato: "texto", agregacao: "nenhuma", getValor: (l) => simNao(l.financiou) },
  { grupo: "venda", key: "financeira", label: "Financeira", formato: "texto", agregacao: "nenhuma", getValor: (l) => l.financeira },
  // ─── Valores (mesmas regras do painel: derivadosVenda) ───
  { grupo: "valores", key: "valor_venda", label: "Valor de venda", formato: "moeda", agregacao: "soma", getValor: (l) => l.valorVenda },
  { grupo: "valores", key: "pct_fipe", label: "% FIPE", formato: "percentual", agregacao: "media", getValor: (l) => pct(derivadosVenda(l).pctFipe) },
  { grupo: "valores", key: "custo_entrada", label: "Custo de entrada", formato: "moeda", agregacao: "soma", getValor: (l) => derivadosVenda(l).custoReal },
  { grupo: "valores", key: "margem", label: "Margem gerencial", formato: "moeda", agregacao: "soma", getValor: (l) => derivadosVenda(l).margemLiquida },
  { grupo: "valores", key: "margem_pct", label: "% Margem", formato: "percentual", agregacao: "media", getValor: (l) => pct(derivadosVenda(l).pctMargem) },
];

export const CATALOGO_VENDAS: ReadonlyMap<string, ColunaDef<LinhaRelatorioVendas>> = new Map(
  COLUNAS_VENDAS.map((c) => [c.key, c]),
);

/** Placa e Modelo saem SEMPRE (o modal mostra marcadas e travadas); só a posição muda. */
export const COLUNAS_VENDAS_FIXAS: readonly string[] = ["placa", "modelo"];
export const COLUNAS_VENDAS_PADRAO: readonly string[] = COLUNAS_VENDAS_FIXAS;

/** Keys válidas, sem repetição, com Placa/Modelo na frente quando faltarem. */
function comColunasFixas(keys: readonly string[]): string[] {
  const validas = keys.filter((k, i) => CATALOGO_VENDAS.has(k) && keys.indexOf(k) === i);
  return [...COLUNAS_VENDAS_FIXAS.filter((k) => !validas.includes(k)), ...validas];
}

/**
 * Ordem de exportação sincronizada com a seleção: mantém a ordem salva das marcadas,
 * descarta as desmarcadas/desconhecidas e põe as recém-marcadas no FIM (ordem do catálogo).
 */
export function reconciliarOrdemVendas(ordem: readonly string[], selecionadas: readonly string[]): string[] {
  const sel = new Set(comColunasFixas(selecionadas));
  const mantidas = ordem.filter((k, i) => sel.has(k) && ordem.indexOf(k) === i);
  const novas = COLUNAS_VENDAS.map((c) => c.key).filter((k) => sel.has(k) && !mantidas.includes(k));
  return [...mantidas, ...novas];
}

// ═══════════════════════════════════════════════════════════════════════════
// Def + meta (o XLSX sai de `vendas-xlsx.ts`, carregado só ao exportar)
// ═══════════════════════════════════════════════════════════════════════════

export type ConstruirDefVendasOpcoes = {
  /** Keys na ordem de saída. Desconhecidas são ignoradas. */
  colunas: readonly string[];
  nomeLoja: string;
  de: string;
  ate: string;
};

export function construirDefVendas(o: ConstruirDefVendasOpcoes): RelatorioDef {
  const colunas: ColunaSaida[] = comColunasFixas(o.colunas).map((key) => ({ tipo: "catalogo", key }));
  return {
    schemaVersion: RELATORIO_DEF_VERSION,
    id: "vendas-customizado",
    nome: `Vendas — ${o.nomeLoja}`,
    fonte: "vendas",
    filtros: { loja: o.nomeLoja, extras: [{ rotulo: "Período", valor: `${isoParaBR(o.de)} a ${isoParaBR(o.ate)}` }] },
    colunas,
    totais: { incluirTotais: true, incluirMedia: true },
    saida: "xlsx",
  };
}

/**
 * "Período: 01/12/2026 a 18/12/2026 | Data: 22/12/2026 | Total de veículos: N", e
 * "| Consignados: N (fora dos totais)" quando o arquivo tem consignadas.
 */
export function montarMetaVendas(
  def: RelatorioDef,
  total: number,
  consignados = 0,
  hojeISO: string = hojeLocal(),
): RenderMetaXLSX {
  const periodo = def.filtros.extras?.find((e) => e.rotulo === "Período")?.valor ?? "";
  return {
    sheetName: "Vendas",
    titulo: def.nome,
    linhaMeta: [
      `Período: ${periodo}`,
      `Data: ${isoParaBR(hojeISO)}`,
      `Total de veículos: ${total}`,
      ...(consignados > 0 ? [`Consignados: ${consignados} (fora dos totais)`] : []),
    ].join("   |   "),
  };
}

/**
 * Valor de TOTAIS/MÉDIA por coluna — exatamente o rodapé "Totais do filtro (sem
 * consignadas)" do painel (`totaisFiltro`): somas e médias SEM consignadas, e as % como
 * razão das somas (ΣVenda/ΣFIPE com FIPE confirmada; ΣMargem/ΣVenda), nunca média das %.
 */
function agregadosSemConsignadas(linhas: readonly LinhaRelatorioVendas[]): Record<string, { linha: "totais" | "media"; valor: number | null }> {
  const t = totaisFiltro([...linhas]);
  const sem = linhas.filter((l) => !l.consignado);
  // Nenhuma venda não consignada com o valor → célula em branco (nunca "R$ 0").
  const temVenda = sem.some((l) => l.valorVenda != null);
  const temCusto = sem.some((l) => derivadosVenda(l).custoReal != null);
  const temMargem = sem.some((l) => derivadosVenda(l).margemLiquida != null);
  return {
    valor_venda: { linha: "totais", valor: temVenda ? t.venda : null },
    custo_entrada: { linha: "totais", valor: temCusto ? somaCampo(sem, (l) => derivadosVenda(l).custoReal) : null },
    margem: { linha: "totais", valor: temMargem ? t.margem : null },
    km: { linha: "media", valor: t.kmMedio },
    dias_estoque: { linha: "media", valor: t.diasMedio },
    pct_fipe: { linha: "media", valor: t.pctFipe == null ? null : t.pctFipe * 100 },
    margem_pct: { linha: "media", valor: t.pctMargem == null ? null : t.pctMargem * 100 },
  };
}

/**
 * Monta o relatório pelo motor genérico (colunas/células) e substitui as linhas
 * TOTAIS/MÉDIA pelas do painel (sem consignadas, % por razão das somas). Puro.
 * O relatório de Estoque não passa por aqui.
 */
export function montarRelatorioVendas(def: RelatorioDef, linhas: readonly LinhaRelatorioVendas[]): RelatorioMontado {
  // Garante Placa/Modelo mesmo num def montado fora de `construirDefVendas`.
  const keysDef = def.colunas.flatMap((c) => (c.tipo === "catalogo" ? [c.key] : []));
  const faltando = COLUNAS_VENDAS_FIXAS.filter((k) => !keysDef.includes(k)).map((key): ColunaSaida => ({ tipo: "catalogo", key }));
  const montado = montarRelatorio<LinhaRelatorioVendas>(
    { ...def, colunas: [...faltando, ...def.colunas], totais: { incluirTotais: false, incluirMedia: false } },
    linhas,
    CATALOGO_VENDAS,
  );
  const nConsig = linhas.filter((l) => l.consignado).length;
  if (linhas.length === nConsig) return montado; // nada fora das consignadas: sem linhas de agregação

  const ag = agregadosSemConsignadas(linhas);
  // Rótulo só em coluna de texto; sem nenhuma, -1 = sem rótulo (nunca por cima de um total).
  const idxRotulo = montado.colunas.findIndex((c) => c.agregacao === "nenhuma");
  const sufixo = nConsig > 0 ? " (sem consignadas)" : "";
  const linha = (qual: "totais" | "media", rotulo: string, incluir: boolean): LinhaAgregacao | null => {
    if (!incluir) return null;
    const celulas: ValorColuna[] = montado.colunas.map((c) => {
      const a = c.key != null ? ag[c.key] : undefined;
      return a && a.linha === qual ? a.valor : null;
    });
    return celulas.some((v) => v != null) ? { rotulo: rotulo + sufixo, rotuloColIndex: idxRotulo, celulas } : null;
  };
  return {
    ...montado,
    totais: linha("totais", "TOTAIS", def.totais.incluirTotais),
    media: linha("media", "MÉDIA", def.totais.incluirMedia),
  };
}
