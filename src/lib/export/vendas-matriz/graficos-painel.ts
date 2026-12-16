/**
 * VENDAS USADOS MATRIZ — dados dos gráficos interativos (ponte, lucro × prejuízo por venda,
 * painel do vendedor). Funções PURAS e sem conta nova: tudo sai de `calcularMetricasBloco`
 * (aba MARGENS do Excel), `calcularDerivadosLinha` e `metricasDe` (Resumo), sobre as
 * mesmas linhas. Consignadas ficam fora de toda margem (regra de 02/10/2026).
 */

import { calcularMetricasBloco } from "./aba-margens";
import { chaveVendedor } from "./filtrar-vendas";
import { mesBrasilia, metricasDe, type MetricasRecorte } from "./resumir-painel";
import { calcularDerivadosLinha, type LinhaVendaMatriz } from "./tipos";

// ═══════════════════════════════════════════════════════════════════════════
// Ponte: Receita → Margem gerencial
// ═══════════════════════════════════════════════════════════════════════════

export type ChaveDegrau = "receita" | "custo" | "lucroBruto" | "despesaGeral" | "forplan" | "impostos" | "comissao" | "adm" | "margem";

/** `total` = Receita (começa do zero) · `desconto` = custo que desce · `resultado` = nível do Excel (começa do zero). */
export type TipoDegrau = "total" | "desconto" | "resultado";

export type Degrau = {
  chave: ChaveDegrau;
  rotulo: string;
  /** Valor com sinal: descontos negativos. */
  valor: number;
  tipo: TipoDegrau;
  /** Faixa vertical da barra [de, até] (de ≤ até não garantido). */
  de: number;
  ate: number;
  /** Valor do degrau numa venda (para a lista da gaveta e o tooltip), com o mesmo sinal de `valor`. */
  porVenda: (l: LinhaVendaMatriz) => number | null;
};

export type Ponte = {
  degraus: Degrau[];
  /** Vendas que entram (sem consignadas). */
  linhas: LinhaVendaMatriz[];
  consignadas: number;
  receita: number;
};

const neg = (v: number | null): number | null => (v == null ? null : -v);

/**
 * Mesmos números da cascata da aba Margens (`passosCascata`) e da aba MARGENS do Excel:
 * Lucro bruto e Margem gerencial são o valor da planilha (vendas sem NF de entrada ficam de
 * fora deles), então a barra de resultado sempre parte do zero e pode não "fechar" com a
 * soma dos descontos — de propósito.
 */
export function montarPonte(linhasMes: LinhaVendaMatriz[]): Ponte {
  const linhas = linhasMes.filter((l) => l.consignado === false);
  const m = calcularMetricasBloco(linhas);
  const degraus: Degrau[] = [];
  let nivel = 0;
  const total = (chave: ChaveDegrau, rotulo: string, valor: number, tipo: "total" | "resultado", porVenda: Degrau["porVenda"]) => {
    degraus.push({ chave, rotulo, valor, tipo, de: 0, ate: valor, porVenda });
    nivel = valor;
  };
  const desconto = (chave: ChaveDegrau, rotulo: string, custo: number, porVenda: Degrau["porVenda"]) => {
    const novo = nivel - custo;
    degraus.push({ chave, rotulo, valor: -custo, tipo: "desconto", de: nivel, ate: novo, porVenda });
    nivel = novo;
  };
  total("receita", "Receita", m.valorVendaTotal, "total", (l) => l.valorVenda);
  desconto("custo", "Custo de entrada", m.custoRealTotal, (l) => neg(calcularDerivadosLinha(l).custoReal));
  total("lucroBruto", "Lucro bruto", m.lucroBrutoTotal, "resultado", (l) => calcularDerivadosLinha(l).lucroBruto);
  desconto("despesaGeral", "Despesa geral", m.despesaGeralTotal, (l) => neg(l.despesaGeral));
  desconto("forplan", "F Plan", m.forplanTotal, (l) => neg(l.forplan));
  desconto("impostos", "Impostos", m.impostosTotal, (l) => neg(l.impostos));
  desconto("comissao", "Comissão", m.comissaoTotal, (l) => neg(l.comissao));
  desconto("adm", "ADM", m.admTotal, (l) => neg(l.adm));
  total("margem", "Margem gerencial", m.margemLiquidaTotal, "resultado", (l) => calcularDerivadosLinha(l).margemLiquida);
  return { degraus, linhas, consignadas: linhasMes.length - linhas.length, receita: m.valorVendaTotal };
}

// ═══════════════════════════════════════════════════════════════════════════
// Lucro × prejuízo por venda
// ═══════════════════════════════════════════════════════════════════════════

export type MargemVenda = { linha: LinhaVendaMatriz; margem: number };

/** Uma barra por venda com margem calculável (sem consignadas), da maior para a menor. */
export function margensPorVenda(linhasMes: LinhaVendaMatriz[]): MargemVenda[] {
  const out: MargemVenda[] = [];
  for (const l of linhasMes) {
    if (l.consignado) continue;
    const m = calcularDerivadosLinha(l).margemLiquida;
    if (m != null) out.push({ linha: l, margem: m });
  }
  return out.sort((a, b) => b.margem - a.margem || a.linha.placa.localeCompare(b.linha.placa, "pt-BR"));
}

export type LucroPrejuizo = { qtdLucro: number; somaLucro: number; qtdPrejuizo: number; somaPrejuizo: number };

export function resumoLucroPrejuizo(vendas: readonly MargemVenda[]): LucroPrejuizo {
  const r: LucroPrejuizo = { qtdLucro: 0, somaLucro: 0, qtdPrejuizo: 0, somaPrejuizo: 0 };
  for (const v of vendas) {
    if (v.margem > 0) {
      r.qtdLucro++;
      r.somaLucro += v.margem;
    } else if (v.margem < 0) {
      r.qtdPrejuizo++;
      r.somaPrejuizo += v.margem;
    }
  }
  return r;
}

// ═══════════════════════════════════════════════════════════════════════════
// Painel do vendedor
// ═══════════════════════════════════════════════════════════════════════════

export type MesVendedor = { mes: number; metricas: MetricasRecorte };

/**
 * Mês a mês do vendedor, de janeiro até `ateMes`, a partir das linhas do ano
 * (`montarLinhasAno`, as mesmas da aba MEDIA do Excel). Mês sem venda = métricas zeradas.
 */
export function serieMensalVendedor(linhasAno: LinhaVendaMatriz[], chave: string, ateMes: number): MesVendedor[] {
  const porMes = new Map<number, LinhaVendaMatriz[]>();
  for (const l of linhasAno) {
    if (l.dataVenda == null || chaveVendedor(l) !== chave) continue;
    const m = mesBrasilia(l.dataVenda);
    if (m > ateMes) continue;
    const lista = porMes.get(m);
    if (lista) lista.push(l);
    else porMes.set(m, [l]);
  }
  return Array.from({ length: ateMes }, (_, i) => ({ mes: i + 1, metricas: metricasDe(porMes.get(i + 1) ?? []) }));
}

export type MediaLoja = {
  /** Vendedores da loja no mês (sem Auto Avaliar e sem "sem vendedor"). */
  vendedores: number;
  qtd: number | null;
  receita: number | null;
  margem: number | null;
  /** Margem % do TOTAL da loja (não média de %). */
  margemPct: number | null;
  ticket: number | null;
  diasEstoque: number | null;
};

/** "Média da loja" do painel do vendedor: total dos vendedores ÷ nº de vendedores no mês. */
export function mediaDaLoja(linhasMes: LinhaVendaMatriz[], chavesVendedores: readonly string[]): MediaLoja {
  const set = new Set(chavesVendedores);
  const doTime = linhasMes.filter((l) => set.has(chaveVendedor(l)));
  const n = set.size;
  const t = metricasDe(doTime);
  return {
    vendedores: n,
    qtd: n > 0 ? t.qtd / n : null,
    receita: n > 0 ? t.receita / n : null,
    margem: n > 0 && t.margem != null ? t.margem / n : null,
    margemPct: t.margemPct,
    ticket: t.ticket,
    diasEstoque: diasEstoqueMedio(doTime),
  };
}

/** Média de dias em estoque das vendas sem consignadas que têm o dado. */
export function diasEstoqueMedio(linhas: LinhaVendaMatriz[]): number | null {
  let soma = 0;
  let n = 0;
  for (const l of linhas) {
    if (l.consignado || l.diasEstoque == null) continue;
    soma += l.diasEstoque;
    n++;
  }
  return n > 0 ? soma / n : null;
}
