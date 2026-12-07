/**
 * carros_prejuizo (doc cerebro-servidor §3, tool 10; definição do Marcos em 07/12/2026).
 *
 * VENDIDOS: margem real pela função canônica `calcMargemVenda` (a mesma das telas Vendas e
 * Insights): valor vendido − custo total NBS (entrada + preparação + frete + floor plan +
 * impostos + comissões + ADM + despesas gerais − ganhos indiretos). Ranking por prejuízo em R$
 * e em %, com a decomposição do custo e as causas (entrada acima da venda, floor plan, preparação,
 * desconto sobre a tabela, dias de estoque…). Consignados ficam de fora por padrão (regra do
 * painel Vendas Usados Matriz: consignado não entra em bloco de margem).
 *
 * ESTOQUE: custo atual oficial NBS (`veiculos.custo_total`, mesmo view-model da tela do carro:
 * `montarCustoEstoqueView`, lucro bruto = preço anunciado − custo total) × preço anunciado × FIPE
 * confiável. O custo cresce com o tempo: a taxa diária de floor plan é DERIVADA dos dados (não há
 * campo direto) e a projeção diz em quantos dias o carro fica no prejuízo. Toda premissa sai na
 * resposta, separando número canônico de número estimado.
 */
import { z } from "zod";
import type { VendaParsed } from "@/lib/parsers/nbs-vendas-xlsx";
import type { VeiculoParsed } from "@/lib/parsers/nbs-xlsx";
import { calcMargemVenda, type MargemDetalhada } from "@/lib/analytics/margem";
import { montarCustoEstoqueView } from "@/lib/veiculos/custo-estoque-view";
import { calcularCustoReal } from "@/lib/export/custo-real";
import { calcularDesvioFipe, itemFipeConfiavel } from "@/lib/fipe/confianca";
import { classificarPatio } from "@/lib/inventory/status";
import { estaReservado } from "@/lib/inventory/reservado";
import { definirTool } from "@cerebro/tools/definicao";
import { chaveGrupo, filtrarVendas } from "@cerebro/tools/vendas";
import {
  ehErroLoja,
  extremosDatas,
  filtrarVeiculos,
  filtroLoja,
  frescorDados,
  isoDia,
  limitar,
  mapaNomesLoja,
  media,
  nomeLoja,
  zData,
  zLimite,
  zLoja,
  zTextoFiltro,
  type ContextoTool,
} from "@cerebro/tools/comum";

// ───── Entrada ─────

export const ENTRADA_PREJUIZO = {
  escopo: z.enum(["vendidos", "estoque", "ambos"]).default("ambos")
    .describe("vendidos = vendas com margem real abaixo do piso; estoque = carros no prejuízo ou que vão entrar nele."),
  inicio: zData.optional().describe("Vendidos: início do período (YYYY-MM-DD)."),
  fim: zData.optional().describe("Vendidos: fim do período, inclusivo."),
  loja: zLoja,
  marca: zTextoFiltro.optional(),
  modelo: zTextoFiltro.optional().describe("Parte do modelo (contém)."),
  vendedor: zTextoFiltro.optional().describe("Vendidos: parte do nome ou código do vendedor."),
  piso_margem: z.number().min(-1_000_000).max(1_000_000).default(0)
    .describe("Vendidos: entram as vendas com margem real MENOR que este valor em R$ (padrão 0 = prejuízo)."),
  piso_margem_pct: z.number().min(-100).max(100).optional()
    .describe("Vendidos: se informado, usa margem % menor que este piso (substitui piso_margem)."),
  incluir_consignados: z.boolean().default(false).describe("Vendidos: incluir vendas consignadas (padrão não)."),
  horizonte_dias: z.number().int().min(1).max(365).default(30)
    .describe("Estoque: sinaliza carros que entram no prejuízo em até N dias no ritmo atual de custo."),
  projecao: z.enum(["floor_plan", "floor_plan_e_despesas"]).default("floor_plan")
    .describe("Estoque: o que cresce por dia na projeção (padrão só floor plan)."),
  ordenar: z.enum(["reais", "pct"]).default("reais").describe("Vendidos: ordem do ranking (prejuízo em R$ ou em %)."),
};

export type ArgsPrejuizo = z.output<z.ZodObject<typeof ENTRADA_PREJUIZO>>;

// ───── Vendidos ─────

export type Causa = { fator: string; valor: number; texto: string };

const brl = (n: number) =>
  `R$ ${n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function decomposicaoVenda(v: VendaParsed, m: MargemDetalhada) {
  if (m.componentes) {
    const c = m.componentes;
    const soma = c.nota_fabrica + c.despesas_oficina + c.frete + c.forplan + c.impostos + c.comissoes + c.adm
      + c.despesas_gerais - c.ganhos_indiretos;
    return {
      fonte: "oficial" as const,
      entrada: c.nota_fabrica,
      preparacao: c.despesas_oficina,
      frete: c.frete,
      floor_plan: c.forplan,
      impostos: c.impostos,
      comissoes: c.comissoes,
      adm: c.adm,
      despesas_gerais: c.despesas_gerais,
      ganhos_indiretos: c.ganhos_indiretos,
      custo_total: m.custo,
      /** custo_total do NBS − soma das parcelas (≠ 0 só por arredondamento do relatório). */
      diferenca_parcelas: m.custo - soma,
    };
  }
  // Sem relatório de custos: só as parcelas que a planilha de vendas traz (parcial).
  return {
    fonte: "fallback" as const,
    entrada: v.total_nota_fabrica,
    preparacao: null,
    frete: null,
    floor_plan: v.custo_floor_plan,
    impostos: null,
    comissoes: v.comissao_vendedor,
    adm: null,
    despesas_gerais: v.despesas_gerais,
    ganhos_indiretos: v.valoriza,
    custo_total: m.custo,
    diferenca_parcelas: null,
  };
}

/** Causas do prejuízo, da maior para a menor (em R$). */
export function causasVenda(v: VendaParsed, m: MargemDetalhada, dec: ReturnType<typeof decomposicaoVenda>): Causa[] {
  const out: Causa[] = [];
  if (dec.entrada != null && dec.entrada > m.valor) {
    out.push({
      fator: "entrada_acima_da_venda",
      valor: dec.entrada - m.valor,
      texto: `Vendido ${brl(dec.entrada - m.valor)} abaixo do valor de entrada (compra cara ou venda barata).`,
    });
  }
  const dias = v.dias_estoque != null ? ` em ${v.dias_estoque} dias de estoque` : "";
  const parcelas: [string, number | null, string][] = [
    ["floor_plan", dec.floor_plan, `Floor plan %v${dias}.`],
    ["preparacao", dec.preparacao, "Preparação/oficina %v."],
    ["despesas_gerais", dec.despesas_gerais, "Despesas gerais %v."],
    ["impostos", dec.impostos, "Impostos %v."],
    ["comissoes", dec.comissoes, "Comissões %v."],
    ["adm", dec.adm, "ADM %v."],
    ["frete", dec.frete, "Frete %v."],
  ];
  for (const [fator, valor, texto] of parcelas) {
    if (valor != null && valor > 0) out.push({ fator, valor, texto: texto.replace("%v", brl(valor)) });
  }
  if (v.preco_venda_tabela != null && v.valor_venda != null && v.preco_venda_tabela > v.valor_venda) {
    const d = v.preco_venda_tabela - v.valor_venda;
    out.push({ fator: "desconto_sobre_tabela", valor: d, texto: `Desconto de ${brl(d)} sobre o preço de tabela.` });
  }
  return out.sort((a, b) => b.valor - a.valor);
}

export function analisarVendidos(args: ArgsPrejuizo, ctx: ContextoTool) {
  const f = filtrarVendas(args, ctx);
  if (!f.ok) return f;
  const custos = ctx.snapshot.datasets.custosPorPlaca;
  const consignados = f.vs.filter((v) => v.consignado);
  const base = args.incluir_consignados ? f.vs : f.vs.filter((v) => !v.consignado);

  const avaliadas = base.map((v) => ({ v, m: calcMargemVenda(v, custos) }));
  const abaixo = avaliadas.filter(({ m }) =>
    args.piso_margem_pct != null ? m.margemPct < args.piso_margem_pct : m.margem < args.piso_margem);

  const linhas = abaixo.map(({ v, m }) => {
    const dec = decomposicaoVenda(v, m);
    const causas = causasVenda(v, m, dec);
    return {
      placa: v.placa,
      chassi_final: v.chassi.slice(-8),
      marca: v.marca,
      modelo: v.modelo,
      ano_modelo: v.ano_modelo,
      loja: { cod_empresa: v.cod_empresa, nome: v.empresa_nome || `Loja ${v.cod_empresa}` },
      vendedor: v.vendedor_nome || v.vendedor_codigo || null,
      data_venda: isoDia(v.data_venda),
      dias_estoque: v.dias_estoque,
      teve_troca: !!v.placa_troca,
      cliente_tipo: v.cliente_tipo ?? null,
      consignado: v.consignado,
      valor_venda: m.valor,
      preco_tabela: v.preco_venda_tabela,
      custo_total: m.custo,
      margem: m.margem,
      margem_pct: m.margemPct,
      prejuizo: Math.max(0, -m.margem),
      margem_fonte: m.fonte,
      margem_sem_bonus: m.componentes ? m.margem - m.componentes.ganhos_indiretos : null,
      decomposicao: dec,
      causa_principal: causas[0]?.fator ?? null,
      causas: causas.slice(0, 4),
    };
  });
  linhas.sort((a, b) => (args.ordenar === "pct" ? a.margem_pct - b.margem_pct : a.margem - b.margem));

  type Linha = (typeof linhas)[number];
  const agrupar = (por: "loja" | "marca" | "modelo" | "vendedor" | "mes") => {
    const g = new Map<string, { qt: number; margem: number; prejuizo: number }>();
    for (const { v, m } of abaixo) {
      const k = chaveGrupo(v, por);
      if (k === null) continue;
      const a = g.get(k) ?? { qt: 0, margem: 0, prejuizo: 0 };
      a.qt++;
      a.margem += m.margem;
      a.prejuizo += Math.max(0, -m.margem);
      g.set(k, a);
    }
    return [...g.entries()]
      .map(([grupo, a]) => ({ grupo, ...a }))
      .sort((x, y) => x.margem - y.margem)
      .slice(0, 10);
  };
  const causasFreq = new Map<string, { qt: number; valor: number }>();
  for (const l of linhas) {
    if (!l.causa_principal) continue;
    const a = causasFreq.get(l.causa_principal) ?? { qt: 0, valor: 0 };
    a.qt++;
    a.valor += l.causas[0].valor;
    causasFreq.set(l.causa_principal, a);
  }
  const dias = (xs: { v: VendaParsed }[]) => media(xs.filter(({ v }) => v.dias_estoque != null).map(({ v }) => v.dias_estoque as number));
  const pctTroca = (xs: { v: VendaParsed }[]) => (xs.length ? (xs.filter(({ v }) => !!v.placa_troca).length / xs.length) * 100 : 0);

  return {
    ok: true as const,
    periodo: { inicio: args.inicio ?? null, fim: args.fim ?? null, ...extremosDatas(base) },
    linhas: linhas as Linha[],
    resumo: {
      vendas_avaliadas: avaliadas.length,
      consignados_excluidos: args.incluir_consignados ? 0 : consignados.length,
      qt_abaixo_do_piso: linhas.length,
      pct_das_vendas: avaliadas.length ? (linhas.length / avaliadas.length) * 100 : 0,
      prejuizo_total: linhas.reduce((a, l) => a + l.prejuizo, 0),
      margem_total_abaixo_do_piso: linhas.reduce((a, l) => a + l.margem, 0),
      com_custo_oficial: linhas.filter((l) => l.margem_fonte === "oficial").length,
      dias_estoque_medio_prejuizo: dias(abaixo),
      dias_estoque_medio_todas: dias(avaliadas),
      pct_com_troca_prejuizo: pctTroca(abaixo),
      pct_com_troca_todas: pctTroca(avaliadas),
      causas_principais: [...causasFreq.entries()]
        .map(([fator, a]) => ({ fator, qt: a.qt, valor: a.valor }))
        .sort((x, y) => y.qt - x.qt),
    },
    por_loja: agrupar("loja"),
    por_marca: agrupar("marca"),
    por_modelo: agrupar("modelo"),
    por_vendedor: agrupar("vendedor"),
    por_mes: agrupar("mes"),
  };
}

// ───── Estoque ─────

/** Mínimo de dias de pátio para a taxa observada no próprio carro valer. */
export const DIAS_MIN_TAXA_OBSERVADA = 7;
/** Carro há tanto tempo sem floor plan lançado é tratado como não financiado. */
export const DIAS_SEM_FLOOR_PLAN = 30;

function mediana(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * Taxas da frota por R$ 1 de aquisição por dia (mediana dos carros com dias ≥ 7 e valor > 0).
 * Usadas quando o carro é novo demais para ter taxa própria.
 */
export function taxasDaFrota(vs: VeiculoParsed[]) {
  const fp: number[] = [];
  const dg: number[] = [];
  for (const v of vs) {
    const dias = v.dias_patio ?? 0;
    const aq = v.valor_aquisicao ?? 0;
    if (dias < DIAS_MIN_TAXA_OBSERVADA || aq <= 0) continue;
    if (v.custo_forplan > 0) fp.push(v.custo_forplan / dias / aq);
    if (v.custo_despesas_gerais > 0) dg.push(v.custo_despesas_gerais / dias / aq);
  }
  return { floor_plan_por_real_dia: mediana(fp), despesas_por_real_dia: mediana(dg), carros_base_floor_plan: fp.length };
}

/**
 * Taxa da frota em unidade legível (a por R$ 1/dia é ~0,0001 e sumiria no arredondamento de
 * 2 casas das tools): R$ por dia para cada R$ 100 mil de aquisição.
 */
export function taxaFrotaLegivel(f: ReturnType<typeof taxasDaFrota>) {
  const por100mil = (x: number | null) => (x == null ? null : x * 100_000);
  return {
    floor_plan_dia_por_100mil_aquisicao: por100mil(f.floor_plan_por_real_dia),
    despesas_dia_por_100mil_aquisicao: por100mil(f.despesas_por_real_dia),
    carros_base_floor_plan: f.carros_base_floor_plan,
  };
}

type TaxaDiaria = {
  floor_plan_dia: number;
  despesas_dia: number;
  total_dia: number;
  base: "observada_no_carro" | "mediana_da_frota" | "sem_floor_plan";
};

export function taxaDiaria(v: VeiculoParsed, frota: ReturnType<typeof taxasDaFrota>, projecao: ArgsPrejuizo["projecao"]): TaxaDiaria {
  const dias = v.dias_patio ?? 0;
  const aq = v.valor_aquisicao ?? 0;
  let base: TaxaDiaria["base"];
  let fp: number;
  let dg: number;
  if (dias >= DIAS_MIN_TAXA_OBSERVADA && v.custo_forplan > 0) {
    base = "observada_no_carro";
    fp = v.custo_forplan / dias;
    dg = v.custo_despesas_gerais / dias;
  } else if (dias >= DIAS_SEM_FLOOR_PLAN && v.custo_forplan === 0) {
    base = "sem_floor_plan";
    fp = 0;
    dg = dias > 0 ? v.custo_despesas_gerais / dias : 0;
  } else {
    base = "mediana_da_frota";
    fp = (frota.floor_plan_por_real_dia ?? 0) * aq;
    dg = (frota.despesas_por_real_dia ?? 0) * aq;
  }
  const despesas = projecao === "floor_plan_e_despesas" ? dg : 0;
  return { floor_plan_dia: fp, despesas_dia: dg, total_dia: fp + despesas, base };
}

export type StatusEstoque = "no_prejuizo" | "vira_prejuizo_no_horizonte" | "custo_acima_da_fipe" | "ok";

function sugestao(status: StatusEstoque, dias: number | null, fipeCobre: boolean | null, taxaDia: number): string {
  const sangria = taxaDia > 0 ? ` Cada dia parado custa ~${brl(taxaDia)}.` : "";
  switch (status) {
    case "no_prejuizo":
      if (fipeCobre) return `Preço anunciado abaixo do custo, mas a FIPE cobre o custo: reprecificar para perto da FIPE.${sangria}`;
      if ((dias ?? 0) > 60) return `Custo acima do preço e da FIPE há mais de 60 dias: avaliar repasse/leilão e realizar o prejuízo agora.${sangria}`;
      return `Custo já acima do preço anunciado: girar rápido (ação comercial/bônus de venda) antes que o floor plan aumente a perda.${sangria}`;
    case "vira_prejuizo_no_horizonte":
      return `Ainda tem margem, mas o custo alcança o preço em breve: priorizar venda (destaque, condição) antes desse prazo.${sangria}`;
    case "custo_acima_da_fipe":
      return `Custo acima da FIPE: preço só se sustenta acima do mercado; vigiar giro e pensar em repasse se não vender.${sangria}`;
    default:
      return "";
  }
}

export function analisarEstoque(args: ArgsPrejuizo, ctx: ContextoTool) {
  const d = ctx.snapshot.datasets;
  const fl = filtroLoja(ctx.snapshot, args.loja);
  if (ehErroLoja(fl)) return fl;
  const todos = d.veiculos;
  const vs = filtrarVeiculos(todos, { cod: fl.cod, marca: args.marca, modelo: args.modelo });
  const frota = taxasDaFrota(todos);
  const nomes = mapaNomesLoja(ctx.snapshot);
  const H = args.horizonte_dias;

  let semPreco = 0;
  let custoEstimado = 0;
  const avaliados = vs.map((v) => {
    const view = montarCustoEstoqueView(v);
    const oficial = v.custo_total != null;
    const custo = oficial ? (v.custo_total as number) : calcularCustoReal(v.valor_aquisicao, v.valoriza);
    if (!oficial) custoEstimado++;
    if (v.preco_venda == null) semPreco++;
    const fipe = itemFipeConfiavel(d.fipe, v.chassi);
    const preco = v.preco_venda;
    const lucro = preco != null && custo != null ? preco - custo : null;
    const lucroFipe = fipe && custo != null ? fipe.precoFipe - custo : null;
    const taxa = taxaDiaria(v, frota, args.projecao);
    let viraEm: number | null = null;
    if (lucro != null) {
      if (lucro < 0) viraEm = 0;
      else if (taxa.total_dia > 0) viraEm = Math.ceil(lucro / taxa.total_dia);
    }
    let status: StatusEstoque = "ok";
    if (lucro != null && lucro < 0) status = "no_prejuizo";
    else if (viraEm != null && viraEm <= H) status = "vira_prejuizo_no_horizonte";
    else if (lucroFipe != null && lucroFipe < 0) status = "custo_acima_da_fipe";
    const desvio = calcularDesvioFipe(preco, fipe?.precoFipe ?? null);
    const aquisicao = v.valor_aquisicao ?? 0;
    return {
      v,
      status,
      lucro,
      viraEm,
      linha: {
        placa: v.placa,
        chassi_final: v.chassi.slice(-8),
        marca: v.marca,
        modelo: v.modelo,
        ano_modelo: v.ano_modelo,
        km: v.km,
        loja: { cod_empresa: v.cod_empresa, nome: nomeLoja(nomes, v.cod_empresa) },
        situacao: classificarPatio(v.patio),
        reservado: estaReservado(v),
        dias_patio: v.dias_patio,
        status,
        preco_anunciado: preco,
        fipe: fipe ? { preco: fipe.precoFipe, referencia: fipe.fipeReferencia } : null,
        desvio_preco_vs_fipe_pct: desvio?.pct ?? null,
        custo_total: custo,
        confianca_custo: oficial ? "oficial_nbs" : "estimado_aquisicao_menos_valoriza",
        composicao_custo: view
          ? {
              aquisicao_liquida_valoriza: view.nota_fabrica - v.valoriza,
              valoriza: v.valoriza,
              preparacao: view.revisoes,
              floor_plan: view.forplan,
              holdback: view.holdback,
              acessorios: view.acessorios,
              adm: view.adm,
              impostos: view.impostos,
              comissoes: view.comissoes,
              despesas_gerais: view.desp_gerais,
            }
          : null,
        lucro_bruto_anunciado: lucro,
        lucro_bruto_anunciado_pct: lucro != null && preco ? (lucro / preco) * 100 : null,
        lucro_bruto_na_fipe: lucroFipe,
        entrada_acima_da_fipe: fipe && aquisicao > 0 ? aquisicao - v.valoriza > fipe.precoFipe : null,
        custo_por_dia: taxa,
        projecao: {
          horizonte_dias: H,
          lucro_bruto_no_horizonte: lucro != null ? lucro - taxa.total_dia * H : null,
          entra_no_prejuizo_em_dias: viraEm,
        },
        sugestao_inicial: sugestao(status, v.dias_patio, lucroFipe != null ? lucroFipe >= 0 : null, taxa.total_dia),
      },
    };
  });

  const ordem: Record<StatusEstoque, number> = { no_prejuizo: 0, vira_prejuizo_no_horizonte: 1, custo_acima_da_fipe: 2, ok: 3 };
  const sinalizados = avaliados
    .filter((a) => a.status !== "ok")
    .sort((a, b) => {
      if (a.status !== b.status) return ordem[a.status] - ordem[b.status];
      if (a.status === "no_prejuizo") return (a.lucro ?? 0) - (b.lucro ?? 0);
      if (a.status === "vira_prejuizo_no_horizonte") return (a.viraEm ?? 0) - (b.viraEm ?? 0);
      return (a.linha.lucro_bruto_na_fipe ?? 0) - (b.linha.lucro_bruto_na_fipe ?? 0);
    });

  const somaLucro = (st: StatusEstoque) =>
    avaliados.filter((a) => a.status === st).reduce((acc, a) => acc + (a.lucro ?? 0), 0);
  return {
    ok: true as const,
    linhas: sinalizados.map((a) => a.linha),
    resumo: {
      carros_avaliados: vs.length,
      sem_preco_anunciado: semPreco,
      custo_estimado_sem_nbs: custoEstimado,
      no_prejuizo: avaliados.filter((a) => a.status === "no_prejuizo").length,
      prejuizo_se_vender_pelo_anunciado: -somaLucro("no_prejuizo"),
      viram_prejuizo_no_horizonte: avaliados.filter((a) => a.status === "vira_prejuizo_no_horizonte").length,
      custo_acima_da_fipe: avaliados.filter((a) => a.status === "custo_acima_da_fipe").length,
      horizonte_dias: H,
      taxa_frota: taxaFrotaLegivel(frota),
    },
  };
}

// ───── Premissas (sempre na resposta) ─────

export function premissas(args: ArgsPrejuizo): { canonicos: string[]; estimados: string[]; regras: string[] } {
  return {
    canonicos: [
      "Vendidos: margem = valor vendido − custo total NBS (calcMargemVenda, a mesma das telas Vendas/Insights). Com relatório de custos (margem_fonte=oficial) bate ao centavo com o NBS; sem ele (fallback) usa o custo consolidado da planilha de vendas.",
      "Estoque: custo_total = cálculo oficial NBS do carro hoje (aquisição + floor plan + revisões + despesas gerais + impostos + comissões + ADM + acessórios − valoriza), o mesmo da tela do carro.",
      "Estoque: FIPE só quando o casamento é confiável (mesma regra das telas).",
    ],
    estimados: [
      "Estoque: lucro bruto = preço anunciado − custo total de hoje. NÃO inclui comissão/impostos da venda ainda não lançados nem desconto de negociação: a margem final tende a ser menor.",
      `Estoque: não existe campo de taxa diária. Floor plan por dia = floor plan acumulado ÷ dias de pátio do próprio carro (com ${DIAS_MIN_TAXA_OBSERVADA}+ dias); carro mais novo usa a mediana da frota por R$ de aquisição; carro com ${DIAS_SEM_FLOOR_PLAN}+ dias e floor plan zero é tratado como não financiado.`,
      args.projecao === "floor_plan_e_despesas"
        ? "Projeção soma floor plan + despesas gerais por dia (despesas gerais podem ser pontuais: a projeção pode exagerar)."
        : "Projeção usa só o floor plan por dia (despesas gerais aparecem como informação, fora da projeção).",
      "Estoque sem custo NBS: custo estimado = aquisição − valoriza (subestima o custo real).",
    ],
    regras: [
      args.piso_margem_pct != null
        ? `Vendidos entram com margem % < ${args.piso_margem_pct}%.`
        : `Vendidos entram com margem < R$ ${args.piso_margem}.`,
      args.incluir_consignados ? "Consignados incluídos." : "Consignados excluídos (não entram em bloco de margem).",
      "A 'margem líquida' do painel Vendas Usados Matriz usa fórmula própria e pode diferir desta.",
    ],
  };
}

// ───── Tool ─────

export const carrosPrejuizo = definirTool({
  nome: "carros_prejuizo",
  descricao:
    "Carros no PREJUÍZO, com a causa. Vendidos: vendas com margem real (fórmula canônica das telas) abaixo do piso, " +
    "ranking em R$ ou %, decomposição do custo (entrada, floor plan, preparação, impostos, comissões, ADM, despesas, " +
    "ganhos indiretos), causas e agregados por loja/marca/modelo/vendedor/mês. Estoque: carros com custo NBS acima do " +
    "preço anunciado, que entram no prejuízo em N dias no ritmo atual de floor plan, ou com custo acima da FIPE, com " +
    "sugestão inicial de ação. Sempre traz as premissas (canônico × estimado).",
  entrada: { ...ENTRADA_PREJUIZO, limite: zLimite },
  executar(args, ctx) {
    const v = args.escopo === "estoque" ? null : analisarVendidos(args, ctx);
    if (v && !v.ok) return v;
    const e = args.escopo === "vendidos" ? null : analisarEstoque(args, ctx);
    if (e && !e.ok) return e;
    const fl = filtroLoja(ctx.snapshot, args.loja);
    return {
      filtros: {
        loja: ehErroLoja(fl) ? null : fl.loja,
        marca: args.marca ?? null,
        modelo: args.modelo ?? null,
        vendedor: args.vendedor ?? null,
      },
      premissas: premissas(args),
      vendidos: v
        ? (() => {
            const lim = limitar(v.linhas, args.limite);
            return {
              periodo: v.periodo,
              resumo: v.resumo,
              total: lim.total,
              truncado: lim.truncado,
              itens: lim.itens,
              por_loja: v.por_loja,
              por_marca: v.por_marca,
              por_modelo: v.por_modelo,
              por_vendedor: v.por_vendedor,
              por_mes: v.por_mes,
            };
          })()
        : null,
      estoque: e
        ? (() => {
            const lim = limitar(e.linhas, args.limite);
            return { resumo: e.resumo, total: lim.total, truncado: lim.truncado, itens: lim.itens };
          })()
        : null,
      dados: frescorDados(ctx),
    };
  },
});
