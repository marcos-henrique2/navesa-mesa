/**
 * relatorio_estoque: a planilha de estoque NO MODELO DO SITE.
 *
 * Gera o MESMO XLSX do botão "Relatório customizado" da tela Estoque, chamando o gerador do site
 * (`construirDefEstoque` + `gerarRelatorioEstoque`, src/lib/export/relatorio/estoque.ts) com o
 * catálogo de colunas do site (`COLUNAS_ESTOQUE`). Título, linha de meta, headers, formatos R$/km,
 * TOTAIS/MÉDIA, autofiltro e colunas em branco amarelas saem idênticos; os valores vêm dos
 * mesmos getters (Custo Real = calcularCustoReal(entrada, valoriza), Valoriza = veiculos.valoriza).
 *
 * Montagem da lista, igual à tela (VeiculosTable → ConfigurarRelatorioEstoqueModal):
 *   - base = `datasets.veiculos` (mesmo prepararDatasets do site, lojas ignoradas já fora), na
 *     ordem do banco (a tela exporta `filtered`, sem a ordenação da tabela);
 *   - loja  = `cod_empresa` exato (filtro "Loja" da tela);
 *   - pátio = `veiculos.patio` exato após trim (filtro "Pátio" da tela; aqui sem caixa/acento);
 *   - preparação: o padrão da tela é "Tudo" (statusFiltro = "all"), ou seja, carro em PREPARAÇÃO
 *     ENTRA. `status` replica o seletor "Tudo / Só estoque real / Só preparação";
 *   - empresa_nome = `lojas[cod].nome.trim()`; fipe = item do batch com plausibilidadeVerificada.
 */
import { z } from "zod";
import type { VeiculoParsed } from "@/lib/parsers/tipos-nbs";
import {
  CATALOGO_ESTOQUE,
  COLUNAS_ESTOQUE,
  type ColunaKey,
  type VeiculoExportavel,
} from "@/lib/export/colunas-estoque";
import { LIMITE_COLUNAS_BRANCO } from "@/lib/export/colunas-branco";
import { construirDefEstoque, gerarRelatorioEstoque } from "@/lib/export/relatorio/estoque";
import { montarRelatorio } from "@/lib/export/relatorio/motor";
import { classificarPatio } from "@/lib/inventory/status";
import { normalizarIdentificador } from "@/lib/utils/placa";
import { definirTool } from "@cerebro/tools/definicao";
import {
  ehErroLoja,
  filtroLoja,
  frescorDados,
  normalizarTexto,
  todasLojas,
  zLoja,
  type ContextoTool,
  type ErroLoja,
  type LojaResumo,
} from "@cerebro/tools/comum";
import { slugArquivo } from "@cerebro/tools/exportar";

const IDS_COLUNAS = COLUNAS_ESTOQUE.map((c) => c.key) as [ColunaKey, ...ColunaKey[]];

/** Seletor "Tudo / Só estoque real / Só preparação" da tela (padrão da tela: Tudo). */
export const STATUS_RELATORIO = ["todos", "estoque_real", "preparacao"] as const;
type StatusRelatorio = (typeof STATUS_RELATORIO)[number];

export const ENTRADA_RELATORIO_ESTOQUE = {
  colunas: z.array(z.enum(IDS_COLUNAS)).min(1).max(IDS_COLUNAS.length)
    .describe("Ids do catálogo do site, NA ORDEM em que devem sair no Excel."),
  colunas_em_branco: z.array(z.string().trim().min(1).max(60)).max(LIMITE_COLUNAS_BRANCO).default([])
    .describe("Colunas editáveis em branco (amarelo claro) no fim, com o nome pedido. Ex.: [\"Preço para venda\"]."),
  loja: zLoja.describe("Filtro por LOJA (cod_empresa): código (ex. 2) ou parte do nome. Só quando o usuário disser loja."),
  patio: z.string().trim().min(1).max(80).optional()
    .describe("Filtro por PÁTIO (campo patio do veículo), ex. \"AEROPORTO\". Só quando o usuário disser pátio."),
  status: z.enum(STATUS_RELATORIO).default("todos")
    .describe("todos (padrão da tela, inclui PREPARAÇÃO) | estoque_real (sem preparação) | preparacao (só preparação)."),
  titulo: z.string().max(80).optional().describe("Título curto para o nome do arquivo (opcional)."),
};

type ArgsRelatorio = z.output<z.ZodObject<typeof ENTRADA_RELATORIO_ESTOQUE>>;

type Recusa = { erro: string; mensagem: string; candidatas?: unknown };

export type ErroPatio = {
  ok: false;
  erro: "patio_nao_encontrado" | "patio_ambiguo";
  termo: string;
  candidatas: { patio: string; veiculos: number }[];
};

/** Pátios existentes no estoque (trim), com a contagem de carros, maior primeiro. */
export function patiosDoEstoque(veiculos: readonly VeiculoParsed[]): { patio: string; veiculos: number }[] {
  const cont = new Map<string, number>();
  for (const v of veiculos) {
    const p = v.patio.trim();
    if (p) cont.set(p, (cont.get(p) ?? 0) + 1);
  }
  return [...cont].map(([patio, n]) => ({ patio, veiculos: n })).sort((a, b) => b.veiculos - a.veiculos || a.patio.localeCompare(b.patio));
}

/**
 * Resolve o nome do pátio: igualdade sem caixa/acento (como o filtro da tela, que é exato).
 * Sem igualdade, um único pátio que contenha o termo vale; vários viram `patio_ambiguo`.
 */
export function resolverPatio(veiculos: readonly VeiculoParsed[], termo: string): { ok: true; patio: string } | ErroPatio {
  const patios = patiosDoEstoque(veiculos);
  const t = normalizarTexto(termo);
  const exato = patios.find((p) => normalizarTexto(p.patio) === t);
  if (exato) return { ok: true, patio: exato.patio };
  const parciais = patios.filter((p) => normalizarTexto(p.patio).includes(t));
  if (parciais.length === 1) return { ok: true, patio: parciais[0].patio };
  return parciais.length > 1
    ? { ok: false, erro: "patio_ambiguo", termo, candidatas: parciais }
    : { ok: false, erro: "patio_nao_encontrado", termo, candidatas: patios };
}

const ehPreparacao = (v: VeiculoParsed) => classificarPatio(v.patio) === "preparacao";

function filtrarStatus(vs: VeiculoParsed[], status: StatusRelatorio): VeiculoParsed[] {
  if (status === "estoque_real") return vs.filter((v) => !ehPreparacao(v));
  if (status === "preparacao") return vs.filter(ehPreparacao);
  return vs;
}

/** FIPE por chassi com o MESMO critério da tela (VeiculosTable.fipePorChassi). */
function fipePorChassi(ctx: ContextoTool): Map<string, number> {
  const mapa = new Map<string, number>();
  for (const item of Object.values(ctx.snapshot.datasets.fipe?.items ?? {})) {
    if (item.plausibilidadeVerificada === true) mapa.set(normalizarIdentificador(item.chassi), item.precoFipe);
  }
  return mapa;
}

/** Quantos carros daria pelo OUTRO critério (pátio ↔ loja), para a resposta avisar. */
function outroCriterio(args: ArgsRelatorio, ctx: ContextoTool, vs: VeiculoParsed[]) {
  const contar = (f: (v: VeiculoParsed) => boolean) => filtrarStatus(vs.filter(f), args.status).length;
  if (args.patio != null && args.loja === undefined) {
    const t = normalizarTexto(args.patio);
    const lojas = todasLojas(ctx.snapshot).filter((l) => normalizarTexto(l.nome).includes(t));
    return {
      criterio: "loja",
      termo: args.patio,
      lojas: lojas.map((l) => ({ ...l, total: contar((v) => v.cod_empresa === l.cod_empresa) })),
    };
  }
  if (typeof args.loja === "string" && args.patio == null && !/^\d+$/.test(args.loja.trim())) {
    const r = resolverPatio(vs, args.loja);
    return r.ok
      ? { criterio: "patio", termo: args.loja, patio: r.patio, total: contar((v) => v.patio.trim() === r.patio) }
      : { criterio: "patio", termo: args.loja, patio: null, total: null };
  }
  return null;
}

export type RelatorioEstoqueMontado = {
  veiculos: VeiculoExportavel[];
  loja: LojaResumo | null;
  patio: string | null;
  status: StatusRelatorio;
  def: ReturnType<typeof construirDefEstoque>;
  outro_criterio: ReturnType<typeof outroCriterio>;
};

/** Filtra e monta o `RelatorioDef` do site. Exportado para teste. */
export function montarRelatorioEstoque(args: ArgsRelatorio, ctx: ContextoTool): RelatorioEstoqueMontado | ErroLoja | ErroPatio {
  const d = ctx.snapshot.datasets;
  const fl = filtroLoja(ctx.snapshot, args.loja);
  if (ehErroLoja(fl)) return fl;
  let patio: string | null = null;
  if (args.patio != null) {
    const rp = resolverPatio(d.veiculos, args.patio);
    if (!rp.ok) return rp;
    patio = rp.patio;
  }
  const filtrados = filtrarStatus(
    d.veiculos.filter((v) => (fl.cod === null || v.cod_empresa === fl.cod) && (patio === null || v.patio.trim() === patio)),
    args.status,
  );
  const fipe = fipePorChassi(ctx);
  const veiculos: VeiculoExportavel[] = filtrados.map((v) => ({
    ...v,
    empresa_nome: d.lojas[v.cod_empresa]?.nome?.trim() ?? null,
    fipe: fipe.get(normalizarIdentificador(v.chassi)) ?? null,
  }));
  // Nome da loja na linha de meta: o mesmo que a tela mostra (cadastro, senão "Loja N").
  const nomeLojaMeta = fl.cod === null ? undefined : d.lojas[fl.cod]?.nome?.trim() || `Loja ${fl.cod}`;
  const colunas = [...new Set(args.colunas)];
  const def = construirDefEstoque({
    colunas,
    colunasBranco: args.colunas_em_branco,
    ordem: [...colunas.map((k) => `col:${k}`), ...args.colunas_em_branco.map((_, i) => `branco:${i}`)],
    filtroLoja: nomeLojaMeta,
    filtroPatio: patio ?? undefined,
  });
  return { veiculos, loja: fl.loja, patio, status: args.status, def, outro_criterio: outroCriterio(args, ctx, d.veiculos) };
}

/** XLSX idêntico ao do site (mesma função), como Buffer para o repositório de arquivos. */
export async function gerarXlsxRelatorioEstoque(m: RelatorioEstoqueMontado): Promise<Buffer> {
  const blob = await gerarRelatorioEstoque(m.def, m.veiculos);
  return Buffer.from(await blob.arrayBuffer());
}

function recusaDe(e: ErroLoja | ErroPatio): Recusa {
  if (e.erro === "loja_ambigua" || e.erro === "loja_nao_encontrada") {
    return { erro: e.erro, mensagem: `Loja "${e.termo}" ambígua ou inexistente. Opções: ${e.candidatas.map((c) => c.nome).join(", ")}` };
  }
  return {
    erro: e.erro,
    mensagem: `Pátio "${e.termo}" ${e.erro === "patio_ambiguo" ? "ambíguo" : "não encontrado"}. Pátios possíveis em candidatas.`,
    candidatas: e.candidatas.slice(0, 40),
  };
}

export const relatorioEstoque = definirTool({
  nome: "relatorio_estoque",
  descricao:
    "Gera a planilha XLSX de ESTOQUE no modelo do \"Relatório customizado\" do site (título NAVESA, linha Data | " +
    "Loja/Pátio | Total, headers amigáveis, R$ e km formatados, TOTAIS/MÉDIA, autofiltro e colunas em branco " +
    "editáveis em amarelo). Use para QUALQUER planilha de estoque. Colunas por id do catálogo: " +
    COLUNAS_ESTOQUE.map((c) => `${c.key}="${c.label}"`).join(", ") +
    ". Custo de entrada sem Valoriza = custo_real; Valoriza = valoriza; dias parado = dias_patio; ano/modelo = ano. " +
    "Filtros separados: `patio` (campo pátio) e `loja` (cod_empresa). O servidor gera o arquivo; a tela mostra o download.",
  entrada: ENTRADA_RELATORIO_ESTOQUE,
  async executar(args, ctx) {
    const salvar = ctx.servicos?.salvarArquivo;
    if (!salvar) return { erro: "exportacao_indisponivel", mensagem: "Exportação de arquivo não está disponível neste canal." };
    const m = montarRelatorioEstoque(args, ctx);
    if ("ok" in m) return recusaDe(m);
    const conteudo = await gerarXlsxRelatorioEstoque(m);
    const recorte = m.patio ? `patio-${m.patio}` : m.loja ? `loja-${m.loja.nome}` : "todas-as-lojas";
    const info = await salvar({
      nomeBase: slugArquivo(args.titulo ?? `relatorio-estoque-${recorte}`),
      formato: "xlsx",
      conteudo,
      linhas: m.veiculos.length,
    });
    ctx.servicos?.aoGerarArquivo?.(info);
    const montado = montarRelatorio(m.def, m.veiculos, CATALOGO_ESTOQUE);
    const totais: Record<string, number> = {};
    montado.colunas.forEach((c, i) => {
      const v = montado.totais?.celulas[i];
      if (typeof v === "number") totais[c.label] = v;
    });
    return {
      ok: true,
      arquivo: { nome: info.nome, formato: info.formato, linhas: info.linhas },
      filtros: {
        criterio: m.patio && m.loja ? "loja e pátio" : m.patio ? "pátio" : m.loja ? "loja" : "todas as lojas",
        loja: m.loja,
        patio: m.patio,
        status: m.status,
      },
      total_veiculos: m.veiculos.length,
      colunas: montado.colunas.map((c) => c.label),
      totais,
      outro_criterio: m.outro_criterio,
      dados: frescorDados(ctx),
      mensagem: "Arquivo pronto: a tela já mostra o botão de download. Não escreva link nem caminho.",
    };
  },
});
