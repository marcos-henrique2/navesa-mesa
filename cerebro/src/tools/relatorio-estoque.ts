/**
 * relatorio_estoque: a planilha de estoque NO MODELO DO SITE.
 *
 * Gera o MESMO XLSX do botão "Relatório customizado" da tela Estoque, chamando o gerador do site
 * (`construirDefEstoque` + `gerarRelatorioEstoque`, src/lib/export/relatorio/estoque.ts) com o
 * catálogo de colunas do site (`COLUNAS_ESTOQUE_PUBLICAS`: sem as colunas só de admin, como o RENAVAM). Título, linha de meta, headers, formatos R$/km,
 * TOTAIS/MÉDIA, autofiltro e colunas em branco amarelas saem idênticos; os valores vêm dos
 * mesmos getters (Custo Real = calcularCustoReal(entrada, valoriza), Valoriza = veiculos.valoriza).
 *
 * Montagem da lista, igual à tela (VeiculosTable → ConfigurarRelatorioEstoqueModal):
 *   - base = `datasets.veiculos` (mesmo prepararDatasets do site, lojas ignoradas já fora), na
 *     ordem do banco (a tela exporta `filtered`, sem a ordenação da tabela);
 *   - loja  = `cod_empresa` exato (filtro "Loja" da tela);
 *   - pátio = `veiculos.patio` (filtro "Pátio" da tela, que é exato após trim; aqui também sem
 *     caixa/acento/espaço duplo, para não perder grafia variante do mesmo pátio);
 *   - preparação: o padrão da tela é "Tudo" (statusFiltro = "all"), ou seja, carro em PREPARAÇÃO
 *     ENTRA. `status` replica o seletor "Tudo / Só estoque real / Só preparação";
 *   - empresa_nome = `lojas[cod].nome.trim()`; fipe = item do batch com plausibilidadeVerificada;
 *   - DEMAIS FILTROS DA TELA (marca, busca, situação, cor, combustível, faixas de ano/km/preço/dias/
 *     idade/margem, data de entrada (dia em America/Sao_Paulo, inclusivo), classe, FIPE, cautelar, repasse, reservado): `passaFiltrosEstoque`
 *     (src/lib/inventory/filtros-estoque.ts), a MESMA função da tela. Os termos de texto são
 *     resolvidos para os valores exatos do estoque por "contém" sem caixa/acento ("Ford" →
 *     "Ford Autos"), e a resposta devolve o valor resolvido;
 *   - ordenação/limite opcionais (a tela exporta na ordem do banco, sem limite).
 * Não existe aqui o filtro de promoção/brinde da tela: as flags não estão no snapshot do cérebro.
 */
import { z } from "zod";
import type { VeiculoParsed } from "@/lib/parsers/tipos-nbs";
import {
  CATALOGO_ESTOQUE,
  COLUNAS_ESTOQUE_PUBLICAS,
  type ColunaKey,
  type VeiculoExportavel,
} from "@/lib/export/colunas-estoque";
import { LIMITE_COLUNAS_BRANCO } from "@/lib/export/colunas-branco";
import { construirDefEstoque, gerarRelatorioEstoque } from "@/lib/export/relatorio/estoque";
import { montarRelatorio } from "@/lib/export/relatorio/motor";
import { classificarPatio } from "@/lib/inventory/status";
import {
  diaIsoOuNull,
  passaFiltrosEstoque,
  periodoEntradaInvertido,
  rotuloPeriodoEntrada,
  type FiltrosEstoque,
} from "@/lib/inventory/filtros-estoque";
import { precoFipeConfiavel } from "@/lib/fipe/confianca";
import { classificarVeiculo, contarPorModelo } from "@/lib/pricing/classificacao";
import type { FiltroExtraRelatorio } from "@/lib/export/relatorio/tipos";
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

// Só as colunas PÚBLICAS: as só de admin (RENAVAM, 066) não podem ser pedidas pelo cérebro (e o
// gerador também as descarta, sem `permitirSomenteAdmin`).
export const IDS_COLUNAS = COLUNAS_ESTOQUE_PUBLICAS.map((c) => c.key) as [ColunaKey, ...ColunaKey[]];

/** Seletor "Tudo / Só estoque real / Só preparação" da tela (padrão da tela: Tudo). */
export const STATUS_RELATORIO = ["todos", "estoque_real", "preparacao"] as const;
type StatusRelatorio = (typeof STATUS_RELATORIO)[number];

const zFaixa = z.number().min(0).optional();
const zDiaIso = z.string().trim().refine((s) => diaIsoOuNull(s) !== null, "data inválida: use YYYY-MM-DD").optional();

/** Colunas quando o usuário não pede nenhuma: o pedido típico do Marcos. */
export const COLUNAS_PADRAO = ["placa", "modelo", "ano", "km", "dias_patio"] as const satisfies readonly ColunaKey[];

export const ENTRADA_RELATORIO_ESTOQUE = {
  colunas: z.array(z.enum(IDS_COLUNAS)).min(1).max(IDS_COLUNAS.length).default([...COLUNAS_PADRAO])
    .describe("Ids do catálogo do site, NA ORDEM em que devem sair no Excel. Sem pedido de colunas: " +
      "placa, modelo, ano (Ano/Modelo), km, dias_patio (padrão)."),
  colunas_em_branco: z.array(z.string().trim().min(1).max(60)).max(LIMITE_COLUNAS_BRANCO).default([])
    .describe("Colunas editáveis em branco (amarelo claro) no fim, com o nome pedido. Ex.: [\"Preço para venda\"]."),
  loja: zLoja.describe("Filtro por LOJA (cod_empresa): código (ex. 2) ou parte do nome. Só quando o usuário disser loja."),
  patio: z.string().trim().min(1).max(80).optional()
    .describe("Filtro por PÁTIO (campo patio do veículo), ex. \"AEROPORTO\". Só quando o usuário disser pátio."),
  status: z.enum(STATUS_RELATORIO).default("todos")
    .describe("todos (padrão da tela, inclui PREPARAÇÃO) | estoque_real (sem preparação) | preparacao (só preparação)."),
  marca: z.string().trim().min(1).max(60).optional()
    .describe("Marca, por palavra sem caixa/acento, somando todas as que casam no recorte: \"Ford\" pega \"Ford Autos\" " +
      "(e \"Ford Caminhao\", se houver no recorte). A resposta traz os valores resolvidos."),
  busca: z.string().trim().min(1).max(80).optional()
    .describe("Busca da tela: placa, chassi, modelo ou marca (contém). Ex.: \"RANGER\", \"QAE2606\"."),
  situacao: z.string().trim().min(1).max(80).optional()
    .describe("Situação do NBS (campo Status/descricao_situacao), por palavra sem caixa/acento (\"disponivel\" não pega " +
      "\"INDISPONIVEL\"). Mais de um valor possível = valor_ambiguo."),
  cor: z.string().trim().min(1).max(40).optional().describe("Cor externa, por palavra sem caixa/acento; ambíguo = valor_ambiguo."),
  combustivel: z.string().trim().min(1).max(40).optional().describe("Combustível, por palavra sem caixa/acento; ambíguo = valor_ambiguo."),
  dias_min: zFaixa.describe("Dias parado (dias_patio) mínimo, inclusivo."),
  dias_max: zFaixa.describe("Dias parado máximo, inclusivo."),
  ano_min: zFaixa.describe("Ano-modelo mínimo, inclusivo."),
  ano_max: zFaixa.describe("Ano-modelo máximo, inclusivo."),
  km_min: zFaixa.describe("KM mínimo, inclusivo."),
  km_max: zFaixa.describe("KM máximo, inclusivo."),
  preco_min: zFaixa.describe("Preço de venda anunciado mínimo (R$), inclusivo."),
  preco_max: zFaixa.describe("Preço de venda anunciado máximo (R$), inclusivo."),
  idade_min: zFaixa.describe("Idade mínima em anos (ano atual − ano de fabricação), inclusiva."),
  idade_max: zFaixa.describe("Idade máxima em anos, inclusiva."),
  margem_min: z.number().optional().describe("Margem % mínima da tela ((preço − custo total) / preço)."),
  margem_max: z.number().optional().describe("Margem % máxima da tela."),
  data_entrada_de: zDiaIso
    .describe("Data de entrada no estoque a partir de (YYYY-MM-DD), inclusiva, pelo dia em Goiânia (America/Sao_Paulo). " +
      "\"Carros que entraram de 01/12 a 07/12\" = data_entrada_de 2026-12-01 + data_entrada_ate 2026-12-07. Carro sem data sai."),
  data_entrada_ate: zDiaIso
    .describe("Data de entrada no estoque até (YYYY-MM-DD), inclusiva (entrou às 23h do dia ainda conta). " +
      "\"Entraram até dia X\" = só data_entrada_ate."),
  classe: z.enum(["A", "B", "C", "D", "E", "showroom", "repasse"]).optional()
    .describe("Classe A–E ou canal (showroom/repasse) da política de classificação."),
  fipe: z.enum(["acima", "abaixo", "sem"]).optional().describe("Preço anunciado acima/abaixo da FIPE confirmada, ou sem FIPE."),
  cautelar: z.enum(["aprovado", "com_restricao", "reprovado", "sem"]).optional().describe("Laudo cautelar."),
  repasse: z.enum(["sim", "nao"]).optional().describe("Critério \"pra repasse\" da tela (idade ≥ 10, km ≥ 100 mil ou ≥ 50 dias)."),
  reservado: z.enum(["sim", "nao"]).optional().describe("Com proposta/reserva no NBS."),
  ordenar_por: z.enum(IDS_COLUNAS).optional()
    .describe("Ordena pela coluna do catálogo (ex. dias_patio). Sem isso, a ordem é a da tela (banco)."),
  ordem: z.enum(["asc", "desc"]).optional()
    .describe("Sentido da ordenação. Padrão: asc (A→Z) para texto; desc (maior primeiro) para números e datas."),
  limite: z.number().int().min(1).max(5000).optional().describe("Só os N primeiros (depois da ordenação). Só se o usuário pedir."),
  titulo: z.string().max(80).optional().describe("Título curto para o nome do arquivo (opcional)."),
};

type ArgsRelatorio = z.output<z.ZodObject<typeof ENTRADA_RELATORIO_ESTOQUE>>;

/** De > Até não tem carro possível: recusa com mensagem clara em vez de devolver "nenhum_veiculo". */
export function refinarRelatorioEstoque(args: ArgsRelatorio, ctx: z.RefinementCtx): void {
  if (periodoEntradaInvertido(args.data_entrada_de, args.data_entrada_ate)) {
    ctx.addIssue({
      code: "custom",
      path: ["data_entrada_de"],
      message: `data_entrada_de (${args.data_entrada_de}) é depois de data_entrada_ate (${args.data_entrada_ate}). ` +
        "Confira o período: se cruza a virada do ano (ex.: 28/12 a 03/01), o ano de data_entrada_ate é o seguinte.",
    });
  }
}

/** Schema completo da entrada (shape + validação entre campos), o mesmo que a tool usa. */
export const SCHEMA_RELATORIO_ESTOQUE = z.object(ENTRADA_RELATORIO_ESTOQUE).strict().superRefine(refinarRelatorioEstoque);

type Recusa = { erro: string; mensagem: string; candidatas?: unknown; filtros?: unknown };

export type ErroPatio = {
  ok: false;
  erro: "patio_nao_encontrado" | "patio_ambiguo";
  termo: string;
  candidatas: { patio: string; veiculos: number }[];
};

/** Mesmo pátio, sem caixa/acento/espaços sobrando (grafias variantes contam como um pátio só). */
export function mesmoPatio(v: VeiculoParsed, patio: string): boolean {
  return normalizarTexto(v.patio) === normalizarTexto(patio);
}

/**
 * Pátios existentes no estoque, agrupados pelo nome normalizado, com a contagem de carros (maior
 * primeiro). O nome exibido é a grafia mais frequente do grupo.
 */
export function patiosDoEstoque(veiculos: readonly VeiculoParsed[]): { patio: string; veiculos: number }[] {
  const grupos = new Map<string, Map<string, number>>();
  for (const v of veiculos) {
    const chave = normalizarTexto(v.patio);
    if (!chave) continue;
    const grafias = grupos.get(chave) ?? new Map<string, number>();
    grafias.set(v.patio.trim(), (grafias.get(v.patio.trim()) ?? 0) + 1);
    grupos.set(chave, grafias);
  }
  return [...grupos.values()]
    .map((grafias) => {
      const [patio] = [...grafias].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
      return { patio, veiculos: [...grafias.values()].reduce((a, n) => a + n, 0) };
    })
    .sort((a, b) => b.veiculos - a.veiculos || a.patio.localeCompare(b.patio));
}

/**
 * Resolve o nome do pátio: igualdade sem caixa/acento (como o filtro da tela, que é exato).
 * Sem igualdade, um único pátio que contenha o termo vale; vários viram `patio_ambiguo`.
 */
export function resolverPatio(
  veiculos: readonly VeiculoParsed[],
  termo: string,
): { ok: true; patio: string; por: "exato" | "parcial" } | ErroPatio {
  const patios = patiosDoEstoque(veiculos);
  const t = normalizarTexto(termo);
  const exato = patios.find((p) => normalizarTexto(p.patio) === t);
  if (exato) return { ok: true, patio: exato.patio, por: "exato" };
  const parciais = patios.filter((p) => normalizarTexto(p.patio).includes(t));
  if (parciais.length === 1) return { ok: true, patio: parciais[0].patio, por: "parcial" };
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
function outroCriterio(args: ArgsRelatorio, ctx: ContextoTool, vs: VeiculoParsed[], loja: LojaResumo | null) {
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
  if (loja != null && args.patio == null) {
    // Loja já resolvida (código ou nome): pátios cujo nome está CONTIDO no nome da loja
    // ("aeroporto" ⊂ "02 navesa ford aeroporto").
    const nomeLoja = normalizarTexto(loja.nome);
    const patios = patiosDoEstoque(vs).filter((p) => nomeLoja.includes(normalizarTexto(p.patio)));
    return {
      criterio: "patio",
      termo: loja.nome,
      patios: patios.map((p) => ({ patio: p.patio, total: contar((v) => mesmoPatio(v, p.patio)) })),
    };
  }
  return null;
}

/** Filtro de texto que não casou com nenhum valor do recorte (nunca cai para "sem filtro"). */
export type ErroValorFiltro = {
  ok: false;
  erro: "valor_filtro_nao_encontrado" | "valor_ambiguo";
  filtro: string;
  termo: string;
  candidatas: { valor: string; veiculos: number }[];
};

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * O termo aparece em limite de palavra: no início do valor ou depois de espaço/pontuação, sem
 * caixa/acento ("disponivel" casa "DISPONÍVEL" e "PRONTO/DISPONIVEL", mas não "INDISPONIVEL").
 */
export function casaPorPalavra(valor: string, termo: string): boolean {
  const t = normalizarTexto(termo);
  if (!t) return false;
  return new RegExp(`(^|[^a-z0-9])${escapeRegex(t)}`).test(normalizarTexto(valor));
}

/**
 * Resolve um termo para os valores EXATOS de um campo de texto (como os selects da tela), dentro
 * do RECORTE passado (loja/pátio/status já aplicados), por limite de palavra:
 *   - "somar" (marca): todos os valores que casam ("Ford" → "Ford Autos" + "Ford Caminhao");
 *   - "unico" (situação, cor, combustível): igualdade sem caixa/acento ganha; senão, só pode
 *     sobrar um valor; mais de um vira `valor_ambiguo` com as candidatas.
 */
export function resolverValores(
  veiculos: readonly VeiculoParsed[],
  campo: (v: VeiculoParsed) => string | null | undefined,
  filtro: string,
  termo: string,
  modo: "somar" | "unico",
): { ok: true; valores: string[] } | ErroValorFiltro {
  const contagem = new Map<string, number>();
  for (const v of veiculos) {
    const x = campo(v);
    if (x) contagem.set(x, (contagem.get(x) ?? 0) + 1);
  }
  const candidatas = (vs: string[]) =>
    vs.map((valor) => ({ valor, veiculos: contagem.get(valor) ?? 0 })).sort((a, b) => b.veiculos - a.veiculos || a.valor.localeCompare(b.valor)).slice(0, 40);
  const todos = [...contagem.keys()];
  const casam = todos.filter((x) => casaPorPalavra(x, termo)).sort((a, b) => a.localeCompare(b));
  if (casam.length === 0) return { ok: false, erro: "valor_filtro_nao_encontrado", filtro, termo, candidatas: candidatas(todos) };
  if (modo === "somar") return { ok: true, valores: casam };
  const t = normalizarTexto(termo);
  const exatos = casam.filter((x) => normalizarTexto(x) === t);
  if (exatos.length > 0) return { ok: true, valores: exatos };
  if (casam.length === 1) return { ok: true, valores: casam };
  return { ok: false, erro: "valor_ambiguo", filtro, termo, candidatas: candidatas(casam) };
}

const ROTULO_STATUS: Record<StatusRelatorio, string> = {
  todos: "Tudo",
  estoque_real: "Só estoque real",
  preparacao: "Só preparação",
};

const brl = (n: number) => `R$ ${n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const int = (n: number) => n.toLocaleString("pt-BR");

/** "60 a 120" | "≥ 60" | "≤ 120" (null = sem filtro). */
function faixa(min: number | undefined, max: number | undefined, fmt: (n: number) => string): string | null {
  if (min != null && max != null) return `${fmt(min)} a ${fmt(max)}`;
  if (min != null) return `≥ ${fmt(min)}`;
  if (max != null) return `≤ ${fmt(max)}`;
  return null;
}

/** Filtros resolvidos (fora loja/pátio, que a meta já mostra) para a linha de meta e a resposta. */
function filtrosExtras(args: ArgsRelatorio, resolvidos: Partial<Record<CampoTexto, string[]>>): FiltroExtraRelatorio[] {
  const lista = (x: string[] | undefined) => (x && x.length > 0 ? x.join(", ") : null);
  const pares: [string, string | null][] = [
    ["Marca", lista(resolvidos.marca)],
    ["Busca", args.busca ?? null],
    ["Situação", lista(resolvidos.situacao)],
    ["Cor", lista(resolvidos.cor)],
    ["Combustível", lista(resolvidos.combustivel)],
    ["Dias parado", faixa(args.dias_min, args.dias_max, int)],
    ["Ano/Modelo", faixa(args.ano_min, args.ano_max, String)],
    ["KM", faixa(args.km_min, args.km_max, int)],
    ["Preço", faixa(args.preco_min, args.preco_max, brl)],
    ["Idade (anos)", faixa(args.idade_min, args.idade_max, int)],
    ["Margem %", faixa(args.margem_min, args.margem_max, (n) => `${n.toLocaleString("pt-BR")}%`)],
    ["Entrada", rotuloPeriodoEntrada(args.data_entrada_de, args.data_entrada_ate)],
    ["Classe", args.classe ?? null],
    ["FIPE", args.fipe ?? null],
    ["Cautelar", args.cautelar ?? null],
    ["Repasse", args.repasse ?? null],
    ["Reservado", args.reservado ?? null],
    ["Status", args.status === "todos" ? null : ROTULO_STATUS[args.status]],
  ];
  return pares.filter((p): p is [string, string] => p[1] != null).map(([rotulo, valor]) => ({ rotulo, valor }));
}

const CAMPOS_TEXTO = {
  marca: (v: VeiculoParsed) => v.marca,
  situacao: (v: VeiculoParsed) => v.descricao_situacao,
  cor: (v: VeiculoParsed) => v.cor_externa,
  combustivel: (v: VeiculoParsed) => v.combustivel,
} as const;
const MODO_TEXTO: Record<keyof typeof CAMPOS_TEXTO, "somar" | "unico"> = {
  marca: "somar",
  situacao: "unico",
  cor: "unico",
  combustivel: "unico",
};

/** Ordem padrão: A→Z para texto; maior primeiro para números e datas ("ano" ordena pelo número). */
export function ordemPadrao(key: ColunaKey): "asc" | "desc" {
  return key !== "ano" && CATALOGO_ESTOQUE.get(key)?.formato === "texto" ? "asc" : "desc";
}
type CampoTexto = keyof typeof CAMPOS_TEXTO;

/** Valor de ordenação: getter do catálogo; "ano" ordena pelo ano-modelo (o texto é "2021/2022"). */
function valorOrdenacao(key: ColunaKey, v: VeiculoExportavel): string | number | null {
  if (key === "ano") return v.ano_modelo ?? v.ano_fabricacao ?? null;
  return CATALOGO_ESTOQUE.get(key)?.getValor(v) ?? null;
}

/** Ordenação estável; vazios sempre no fim. */
function ordenar(vs: VeiculoExportavel[], key: ColunaKey, ordem: "asc" | "desc"): VeiculoExportavel[] {
  const sinal = ordem === "asc" ? 1 : -1;
  return vs
    .map((v, i) => ({ v, i, x: valorOrdenacao(key, v) }))
    .sort((a, b) => {
      if (a.x == null || a.x === "") return b.x == null || b.x === "" ? a.i - b.i : 1;
      if (b.x == null || b.x === "") return -1;
      const c = typeof a.x === "number" && typeof b.x === "number" ? a.x - b.x : String(a.x).localeCompare(String(b.x), "pt-BR");
      return c !== 0 ? c * sinal : a.i - b.i;
    })
    .map((o) => o.v);
}

/** Os filtros não deixaram nenhum carro: a tool não gera arquivo vazio. */
export type ErroNenhumVeiculo = {
  ok: false;
  erro: "nenhum_veiculo";
  filtros: {
    loja: LojaResumo | null;
    patio: string | null;
    status: StatusRelatorio;
    valores_resolvidos: Partial<Record<CampoTexto, string[]>>;
    demais: FiltroExtraRelatorio[];
  };
};

export type RelatorioEstoqueMontado = {
  veiculos: VeiculoExportavel[];
  /** Total que passou nos filtros, antes do `limite`. */
  total_filtrado: number;
  loja: LojaResumo | null;
  patio: string | null;
  /** "parcial" quando o termo não era o nome exato do pátio (a resposta deve avisar). */
  patio_resolvido_por: "exato" | "parcial" | null;
  status: StatusRelatorio;
  /** Valores exatos do estoque que cada termo de texto casou (ex. marca: ["Ford Autos"]). */
  valores_resolvidos: Partial<Record<CampoTexto, string[]>>;
  /** Filtros além de loja/pátio, como saem na linha de meta. */
  filtros_extras: FiltroExtraRelatorio[];
  /** Período de entrada aplicado (dias ISO resolvidos), ou null sem esse filtro. */
  data_entrada: { de: string | null; ate: string | null } | null;
  ordenacao: { por: ColunaKey; ordem: "asc" | "desc" } | null;
  limite: number | null;
  def: ReturnType<typeof construirDefEstoque>;
  outro_criterio: ReturnType<typeof outroCriterio>;
};

/** Filtra e monta o `RelatorioDef` do site. Exportado para teste. */
export function montarRelatorioEstoque(
  args: ArgsRelatorio,
  ctx: ContextoTool,
): RelatorioEstoqueMontado | ErroLoja | ErroPatio | ErroValorFiltro | ErroNenhumVeiculo {
  const d = ctx.snapshot.datasets;
  const fl = filtroLoja(ctx.snapshot, args.loja);
  if (ehErroLoja(fl)) return fl;
  let patio: string | null = null;
  let patioPor: "exato" | "parcial" | null = null;
  if (args.patio != null) {
    const rp = resolverPatio(d.veiculos, args.patio);
    if (!rp.ok) return rp;
    patio = rp.patio;
    patioPor = rp.por;
  }
  // Termos de texto resolvidos DENTRO do recorte loja/pátio/status: a meta não mostra valor que
  // não existe ali (ex.: "Ford Caminhao" num pátio sem caminhão).
  const recorte = filtrarStatus(
    d.veiculos.filter((v) => (fl.cod === null || v.cod_empresa === fl.cod) && (patio === null || mesmoPatio(v, patio))),
    args.status,
  );
  const resolvidos: Partial<Record<CampoTexto, string[]>> = {};
  for (const campo of Object.keys(CAMPOS_TEXTO) as CampoTexto[]) {
    const termo = args[campo];
    if (termo == null) continue;
    const r = resolverValores(recorte, CAMPOS_TEXTO[campo], campo, termo, MODO_TEXTO[campo]);
    if (!r.ok) return r;
    resolvidos[campo] = r.valores;
  }

  const anoRef = ctx.agora.getFullYear();
  const contagem = contarPorModelo(d.veiculos);
  const filtros: FiltrosEstoque = {
    loja: fl.cod,
    // Pátio: as grafias (trim) do grupo resolvido, comparadas como a tela compara.
    patios: patio === null ? null : [...new Set(d.veiculos.filter((v) => mesmoPatio(v, patio)).map((v) => v.patio.trim()))],
    marcas: resolvidos.marca ?? null,
    situacoes: resolvidos.situacao ?? null,
    cores: resolvidos.cor ?? null,
    combustiveis: resolvidos.combustivel ?? null,
    busca: args.busca ?? null,
    classe: args.classe ?? null,
    fipe: args.fipe ?? null,
    cautelar: args.cautelar ?? null,
    repasse: args.repasse ?? null,
    reservado: args.reservado ?? null,
    anoMin: args.ano_min ?? null, anoMax: args.ano_max ?? null,
    kmMin: args.km_min ?? null, kmMax: args.km_max ?? null,
    precoMin: args.preco_min ?? null, precoMax: args.preco_max ?? null,
    diasMin: args.dias_min ?? null, diasMax: args.dias_max ?? null,
    idadeMin: args.idade_min ?? null, idadeMax: args.idade_max ?? null,
    margemMin: args.margem_min ?? null, margemMax: args.margem_max ?? null,
    dataEntradaDe: diaIsoOuNull(args.data_entrada_de), dataEntradaAte: diaIsoOuNull(args.data_entrada_ate),
  };
  const filtrados = filtrarStatus(
    d.veiculos.filter((v) =>
      passaFiltrosEstoque(v, filtros, {
        anoRef,
        classificacao: (x) => classificarVeiculo(x, { anoReferencia: anoRef, contagemPorModelo: contagem, cautelar: d.cautelares[x.chassi] ?? null }),
        cautelares: d.cautelares,
        precoFipe: (chassi) => precoFipeConfiavel(d.fipe, chassi),
      })),
    args.status,
  );
  const fipe = fipePorChassi(ctx);
  const enriquecidos: VeiculoExportavel[] = filtrados.map((v) => ({
    ...v,
    empresa_nome: d.lojas[v.cod_empresa]?.nome?.trim() ?? null,
    fipe: fipe.get(normalizarIdentificador(v.chassi)) ?? null,
  }));
  const extras = filtrosExtras(args, resolvidos);
  if (enriquecidos.length === 0) {
    return {
      ok: false,
      erro: "nenhum_veiculo",
      filtros: { loja: fl.loja, patio, status: args.status, valores_resolvidos: resolvidos, demais: extras },
    };
  }
  const ordem = args.ordenar_por ? (args.ordem ?? ordemPadrao(args.ordenar_por)) : null;
  const ordenados = args.ordenar_por && ordem ? ordenar(enriquecidos, args.ordenar_por, ordem) : enriquecidos;
  const veiculos = args.limite != null ? ordenados.slice(0, args.limite) : ordenados;

  // Nome da loja na linha de meta: o mesmo que a tela mostra (cadastro, senão "Loja N").
  const nomeLojaMeta = fl.cod === null ? undefined : d.lojas[fl.cod]?.nome?.trim() || `Loja ${fl.cod}`;
  const colunas = [...new Set(args.colunas)];
  const def = construirDefEstoque({
    colunas,
    colunasBranco: args.colunas_em_branco,
    ordem: [...colunas.map((k) => `col:${k}`), ...args.colunas_em_branco.map((_, i) => `branco:${i}`)],
    filtroLoja: nomeLojaMeta,
    filtroPatio: patio ?? undefined,
    filtrosExtras: [
      ...extras,
      ...(args.ordenar_por
        ? [{ rotulo: "Ordem", valor: `${COLUNAS_ESTOQUE_PUBLICAS.find((c) => c.key === args.ordenar_por)?.label ?? args.ordenar_por} (${ordem === "desc" ? "decrescente" : "crescente"})` }]
        : []),
      ...(args.limite != null ? [{ rotulo: "Limite", valor: `${args.limite} primeiros de ${enriquecidos.length}` }] : []),
    ],
  });
  return {
    veiculos,
    total_filtrado: enriquecidos.length,
    loja: fl.loja,
    patio,
    patio_resolvido_por: patioPor,
    status: args.status,
    valores_resolvidos: resolvidos,
    filtros_extras: extras,
    data_entrada: filtros.dataEntradaDe || filtros.dataEntradaAte
      ? { de: filtros.dataEntradaDe ?? null, ate: filtros.dataEntradaAte ?? null }
      : null,
    ordenacao: args.ordenar_por && ordem ? { por: args.ordenar_por, ordem } : null,
    limite: args.limite ?? null,
    def,
    outro_criterio: outroCriterio(args, ctx, d.veiculos, fl.loja),
  };
}

/** XLSX idêntico ao do site (mesma função), como Buffer para o repositório de arquivos. */
export async function gerarXlsxRelatorioEstoque(m: RelatorioEstoqueMontado): Promise<Buffer> {
  const blob = await gerarRelatorioEstoque(m.def, m.veiculos);
  return Buffer.from(await blob.arrayBuffer());
}

function recusaDe(e: ErroLoja | ErroPatio | ErroValorFiltro | ErroNenhumVeiculo): Recusa {
  if (e.erro === "nenhum_veiculo") {
    return {
      erro: e.erro,
      mensagem: "Nenhum carro do estoque passa nesses filtros. Nenhum arquivo foi gerado; diga isso com os filtros usados.",
      filtros: e.filtros,
    };
  }
  if (e.erro === "loja_ambigua" || e.erro === "loja_nao_encontrada") {
    return { erro: e.erro, mensagem: `Loja "${e.termo}" ambígua ou inexistente. Opções: ${e.candidatas.map((c) => c.nome).join(", ")}` };
  }
  if (e.erro === "valor_filtro_nao_encontrado") {
    return {
      erro: e.erro,
      mensagem: `Nenhum carro do recorte tem ${e.filtro} com a palavra "${e.termo}". Valores existentes em candidatas. Não gere planilha sem esse filtro.`,
      candidatas: e.candidatas,
    };
  }
  if (e.erro === "valor_ambiguo") {
    return {
      erro: e.erro,
      mensagem: `"${e.termo}" casa com mais de um valor de ${e.filtro} (em candidatas). Pergunte qual o usuário quer; não gere planilha.`,
      candidatas: e.candidatas,
    };
  }
  return {
    erro: e.erro,
    mensagem: `Pátio "${e.termo}" ${e.erro === "patio_ambiguo" ? "ambíguo" : "não encontrado"}. Pátios possíveis em candidatas.`,
    candidatas: e.candidatas.slice(0, 40),
  };
}

/** Data/hora do snapshot de estoque, crua (ISO) e em pt-BR (America/Sao_Paulo). */
export function snapshotEstoque(ctx: ContextoTool): { gerado_em: string | null; gerado_em_br: string | null } {
  const iso = ctx.snapshot.estoqueGeradoEm;
  const br = iso && !Number.isNaN(Date.parse(iso))
    ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(new Date(iso))
    : null;
  return { gerado_em: iso, gerado_em_br: br };
}

export const relatorioEstoque = definirTool({
  nome: "relatorio_estoque",
  descricao:
    "Gera a planilha XLSX de ESTOQUE no modelo do \"Relatório customizado\" do site (título NAVESA, linha Data | " +
    "Loja/Pátio | Total, headers amigáveis, R$ e km formatados, TOTAIS/MÉDIA, autofiltro e colunas em branco " +
    "editáveis em amarelo). Use para QUALQUER planilha de estoque. Colunas por id do catálogo: " +
    COLUNAS_ESTOQUE_PUBLICAS.map((c) => `${c.key}="${c.label}"`).join(", ") +
    ". Custo de entrada sem Valoriza = custo_real; Valoriza = valoriza; dias parado = dias_patio; ano/modelo = ano. " +
    "Filtros = os MESMOS da tela de Estoque: `patio` (campo pátio) e `loja` (cod_empresa) separados; `marca`, " +
    "`situacao`, `cor`, `combustivel` (por palavra, sem caixa/acento, dentro do recorte loja/pátio: \"Ford\" → " +
    "\"Ford Autos\"; situação/cor/combustível ambíguos = valor_ambiguo); `busca` (placa/chassi/modelo); faixas " +
    "dias_min/max, ano_min/max, km_min/max, preco_min/max, idade_min/max, margem_min/max; data_entrada_de/ate " +
    "(YYYY-MM-DD, inclusivas, dia em Goiânia: \"carros que entraram de X a Y\" ou \"até X\"; só carros que ESTÃO no " +
    "estoque, vendidos não entram); classe, fipe, cautelar, " +
    "repasse, reservado; status (preparação). Também ordenar_por/ordem (padrão: texto A→Z, números maior primeiro) e " +
    "limite. Sem colunas pedidas: placa, modelo, ano, km, dias_patio. Não há filtro de promoção/brinde. Nenhum carro = " +
    "nenhum_veiculo, sem arquivo. A resposta traz os filtros aplicados com o valor resolvido, o total e a data do snapshot. " +
    "O servidor gera o arquivo; a tela mostra o download.",
  entrada: ENTRADA_RELATORIO_ESTOQUE,
  refinar: refinarRelatorioEstoque,
  async executar(args, ctx) {
    const salvar = ctx.servicos?.salvarArquivo;
    if (!salvar) return { erro: "exportacao_indisponivel", mensagem: "Exportação de arquivo não está disponível neste canal." };
    const m = montarRelatorioEstoque(args, ctx);
    if ("ok" in m) return recusaDe(m);
    const conteudo = await gerarXlsxRelatorioEstoque(m);
    const snapshot = snapshotEstoque(ctx);
    const recorte = [
      m.patio ? `patio-${m.patio}` : m.loja ? `loja-${m.loja.nome}` : "todas-as-lojas",
      ...(args.marca ? [args.marca] : []),
    ].join("-");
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
        patio_resolvido_por: m.patio_resolvido_por,
        status: m.status,
        valores_resolvidos: m.valores_resolvidos,
        ...(m.data_entrada ? { data_entrada: m.data_entrada } : {}),
        demais: m.filtros_extras,
        ordenacao: m.ordenacao,
        limite: m.limite,
      },
      total_veiculos: m.veiculos.length,
      total_antes_do_limite: m.total_filtrado,
      colunas: montado.colunas.map((c) => c.label),
      totais,
      outro_criterio: m.outro_criterio,
      snapshot_estoque: snapshot,
      dados: frescorDados(ctx),
      mensagem: "Arquivo pronto: a tela já mostra o botão de download. Não escreva link nem caminho.",
    };
  },
});
