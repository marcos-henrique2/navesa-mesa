/**
 * exportar_planilha (doc cerebro-servidor §3, tool 11).
 *
 * O modelo escolhe a FONTE (uma análise com os mesmos argumentos da tool, ou um SQL) e o
 * servidor recalcula tudo, sem limite de linhas, com as mesmas funções das tools. O modelo nunca
 * redigita números nem escolhe caminho/nome de arquivo: id e nome são do servidor
 * (web/arquivos.ts). Devolve só nome, formato, linhas e os totais.
 */
import { z, ZodError } from "zod";
import { calcMargemVenda } from "@/lib/analytics/margem";
import { definirTool } from "@cerebro/tools/definicao";
import { ehErroLoja, isoDia, type ContextoTool, type ErroLoja } from "@cerebro/tools/comum";
import { ENTRADA_CARROS_PARADOS, listarParados } from "@cerebro/tools/estoque";
import { ENTRADA_VENDAS_PERIODO, calcularVendasPeriodo, type ErroPeriodo } from "@cerebro/tools/vendas";
import { ENTRADA_PREJUIZO, analisarEstoque, analisarVendidos } from "@cerebro/tools/prejuizo";
import { ErroSql } from "@cerebro/data/sql-seguro";
import { gerarCsv, gerarXlsx, somarTotais, type ColunaPlanilha, type Planilha } from "@cerebro/export/planilha";

/** Teto de linhas exportadas por SQL (doc §3.1). */
export const EXPORT_SQL_MAX_LINHAS = 50_000;
/** Teto do resultado em bytes (cortado no banco: ver sqlEmbrulhado). */
const EXPORT_SQL_MAX_BYTES = 20 * 1024 * 1024;

export const FONTES_EXPORTACAO = [
  "carros_parados",
  "vendas_periodo",
  "carros_prejuizo_vendidos",
  "carros_prejuizo_estoque",
  "consulta_sql",
] as const;
type Fonte = (typeof FONTES_EXPORTACAO)[number];

type Recusa = { erro: string; mensagem: string };
const recusa = (erro: string, mensagem: string): Recusa => ({ erro, mensagem });

function recusaDe(e: ErroLoja | ErroPeriodo): Recusa {
  if (e.erro === "periodo_invalido") return recusa(e.erro, e.mensagem);
  return recusa(e.erro, `Loja "${e.termo}" ambígua ou inexistente. Opções: ${e.candidatas.map((c) => c.nome).join(", ")}`);
}

const col = (chave: string, rotulo: string, formato: ColunaPlanilha["formato"] = "texto"): ColunaPlanilha =>
  ({ chave, rotulo, formato });

function agoraBr(d: Date): string {
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(d);
}

function metaFiltros(f: Record<string, unknown>, ctx: ContextoTool): string {
  const partes = Object.entries(f)
    .filter(([, v]) => v != null && v !== "")
    .map(([k, v]) => `${k}: ${typeof v === "object" ? (v as { nome?: string }).nome ?? JSON.stringify(v) : String(v)}`);
  const est = ctx.snapshot.estoqueGeradoEm ? ` · estoque de ${agoraBr(new Date(ctx.snapshot.estoqueGeradoEm))}` : "";
  return `Gerado em ${agoraBr(ctx.agora)}${est}${partes.length ? " · " + partes.join(" · ") : ""}`;
}

function parse<S extends z.ZodRawShape>(shape: S, args: unknown): z.output<z.ZodObject<S>> {
  return z.object(shape).strict().parse(args ?? {});
}

/** Monta a planilha da fonte. Exportado para teste (mesmas linhas/totais das tools). */
export async function montarPlanilha(fonte: Fonte, argumentos: unknown, sql: string | undefined, ctx: ContextoTool): Promise<Planilha | Recusa> {
  switch (fonte) {
    case "carros_parados": {
      const a = parse(ENTRADA_CARROS_PARADOS, argumentos);
      const r = listarParados(a, ctx);
      if (ehErroLoja(r)) return recusaDe(r);
      return {
        titulo: `NAVESA · Carros parados há mais de ${a.dias_min} dias`,
        meta: metaFiltros(r.filtros, ctx),
        aba: "Parados",
        colunas: [
          col("placa", "Placa"), col("marca", "Marca"), col("modelo", "Modelo"), col("ano_modelo", "Ano mod.", "inteiro"),
          col("km", "Km", "km"), col("loja", "Loja"), col("patio", "Pátio"), col("situacao", "Situação"),
          col("dias_patio", "Dias pátio", "inteiro"), col("custo_aquisicao", "Custo aquisição", "moeda"),
          col("custo_total", "Custo total NBS", "moeda"), col("preco_venda", "Preço anunciado", "moeda"),
          col("fipe", "FIPE", "moeda"), col("desvio_fipe_pct", "Preço vs FIPE", "percentual"),
          col("classe", "Classe"), col("canal", "Canal"), col("cautelar", "Cautelar"), col("reservado", "Reservado"),
        ],
        linhas: r.ordenados.map((v) => {
          const l = r.linha(v);
          return {
            placa: l.placa, marca: l.marca, modelo: l.modelo, ano_modelo: l.ano_modelo, km: l.km, loja: l.loja.nome,
            patio: l.patio, situacao: l.situacao, dias_patio: l.dias_patio, custo_aquisicao: l.custo_aquisicao,
            custo_total: l.custo_total, preco_venda: l.preco_venda, fipe: l.fipe?.preco ?? null,
            desvio_fipe_pct: l.desvio_fipe?.pct ?? null, classe: l.classificacao.classe, canal: l.classificacao.canal,
            cautelar: l.cautelar, reservado: l.reservado,
          };
        }),
        totais: ["custo_aquisicao", "custo_total", "preco_venda"],
      };
    }
    case "vendas_periodo": {
      const a = parse(ENTRADA_VENDAS_PERIODO, argumentos);
      const r = calcularVendasPeriodo(a, ctx);
      if (!r.ok) return recusaDe(r);
      const meta = metaFiltros({ ...r.filtros, inicio: a.inicio, fim: a.fim }, ctx);
      if (a.agrupar_por === "nenhum") {
        const custos = ctx.snapshot.datasets.custosPorPlaca;
        return {
          titulo: "NAVESA · Vendas (margem real)",
          meta,
          aba: "Vendas",
          colunas: [
            col("data_venda", "Data", "data"), col("placa", "Placa"), col("marca", "Marca"), col("modelo", "Modelo"),
            col("loja", "Loja"), col("vendedor", "Vendedor"), col("valor", "Valor venda", "moeda"),
            col("custo", "Custo total", "moeda"), col("margem", "Margem", "moeda"), col("margem_pct", "Margem %", "percentual"),
            col("fonte", "Fonte do custo"), col("dias_estoque", "Dias estoque", "inteiro"), col("troca", "Troca"),
          ],
          linhas: r.vs.map((v) => {
            const m = calcMargemVenda(v, custos);
            return {
              data_venda: isoDia(v.data_venda), placa: v.placa, marca: v.marca, modelo: v.modelo,
              loja: v.empresa_nome || `Loja ${v.cod_empresa}`, vendedor: v.vendedor_nome, valor: m.valor, custo: m.custo,
              margem: m.margem, margem_pct: m.margemPct, fonte: m.fonte, dias_estoque: v.dias_estoque, troca: !!v.placa_troca,
            };
          }),
          totais: ["valor", "custo", "margem"],
        };
      }
      return {
        titulo: `NAVESA · Vendas por ${a.agrupar_por}`,
        meta,
        aba: `Por ${a.agrupar_por}`,
        colunas: [
          col("grupo", a.agrupar_por), col("qt", "Qtd", "inteiro"), col("faturamento", "Faturamento", "moeda"),
          col("custo", "Custo", "moeda"), col("margem", "Margem", "moeda"), col("margem_pct", "Margem %", "percentual"),
          col("ganhos_indiretos", "Ganhos indiretos", "moeda"), col("margem_sem_bonus", "Margem sem bônus", "moeda"),
          col("dias_estoque_medio", "Dias estoque (média)", "numero"), col("pct_com_troca", "% com troca", "percentual"),
        ],
        linhas: r.linhas,
        totais: ["qt", "faturamento", "custo", "margem", "ganhos_indiretos", "margem_sem_bonus"],
      };
    }
    case "carros_prejuizo_vendidos": {
      const a = parse(ENTRADA_PREJUIZO, argumentos ?? {});
      const r = analisarVendidos(a, ctx);
      if (!r.ok) return recusaDe(r);
      return {
        titulo: "NAVESA · Vendas no prejuízo (margem real)",
        meta: metaFiltros({ inicio: a.inicio, fim: a.fim, loja: a.loja, marca: a.marca, modelo: a.modelo, vendedor: a.vendedor }, ctx),
        aba: "Prejuízo vendidos",
        colunas: [
          col("data_venda", "Data", "data"), col("placa", "Placa"), col("marca", "Marca"), col("modelo", "Modelo"),
          col("loja", "Loja"), col("vendedor", "Vendedor"), col("dias_estoque", "Dias estoque", "inteiro"),
          col("valor_venda", "Valor venda", "moeda"), col("preco_tabela", "Preço tabela", "moeda"),
          col("entrada", "Entrada", "moeda"), col("preparacao", "Preparação", "moeda"), col("floor_plan", "Floor plan", "moeda"),
          col("impostos", "Impostos", "moeda"), col("comissoes", "Comissões", "moeda"), col("adm", "ADM", "moeda"),
          col("despesas_gerais", "Desp. gerais", "moeda"), col("frete", "Frete", "moeda"),
          col("ganhos_indiretos", "Ganhos indiretos", "moeda"), col("custo_total", "Custo total", "moeda"),
          col("margem", "Margem", "moeda"), col("margem_pct", "Margem %", "percentual"), col("fonte", "Fonte do custo"),
          col("causa", "Causa principal"),
        ],
        linhas: r.linhas.map((l) => ({
          data_venda: l.data_venda, placa: l.placa, marca: l.marca, modelo: l.modelo, loja: l.loja.nome, vendedor: l.vendedor,
          dias_estoque: l.dias_estoque, valor_venda: l.valor_venda, preco_tabela: l.preco_tabela,
          entrada: l.decomposicao.entrada, preparacao: l.decomposicao.preparacao, floor_plan: l.decomposicao.floor_plan,
          impostos: l.decomposicao.impostos, comissoes: l.decomposicao.comissoes, adm: l.decomposicao.adm,
          despesas_gerais: l.decomposicao.despesas_gerais, frete: l.decomposicao.frete,
          ganhos_indiretos: l.decomposicao.ganhos_indiretos, custo_total: l.custo_total, margem: l.margem,
          margem_pct: l.margem_pct, fonte: l.margem_fonte, causa: l.causas[0]?.texto ?? null,
        })),
        totais: ["valor_venda", "custo_total", "margem"],
      };
    }
    case "carros_prejuizo_estoque": {
      const a = parse(ENTRADA_PREJUIZO, argumentos ?? {});
      const r = analisarEstoque(a, ctx);
      if (!r.ok) return recusaDe(r);
      return {
        titulo: "NAVESA · Estoque no prejuízo ou a caminho",
        meta: metaFiltros({ loja: a.loja, marca: a.marca, modelo: a.modelo, horizonte_dias: a.horizonte_dias }, ctx),
        aba: "Prejuízo estoque",
        colunas: [
          col("placa", "Placa"), col("marca", "Marca"), col("modelo", "Modelo"), col("loja", "Loja"),
          col("dias_patio", "Dias pátio", "inteiro"), col("status", "Situação"), col("preco", "Preço anunciado", "moeda"),
          col("fipe", "FIPE", "moeda"), col("custo_total", "Custo total", "moeda"), col("confianca", "Confiança do custo"),
          col("floor_plan", "Floor plan acumulado", "moeda"), col("preparacao", "Preparação", "moeda"),
          col("lucro", "Lucro bruto no anunciado", "moeda"), col("lucro_fipe", "Lucro bruto na FIPE", "moeda"),
          col("custo_dia", "Custo/dia (projeção)", "moeda"), col("dias_ate_prejuizo", "Dias até prejuízo", "inteiro"),
          col("sugestao", "Sugestão inicial"),
        ],
        linhas: r.linhas.map((l) => ({
          placa: l.placa, marca: l.marca, modelo: l.modelo, loja: l.loja.nome, dias_patio: l.dias_patio, status: l.status,
          preco: l.preco_anunciado, fipe: l.fipe?.preco ?? null, custo_total: l.custo_total, confianca: l.confianca_custo,
          floor_plan: l.composicao_custo?.floor_plan ?? null, preparacao: l.composicao_custo?.preparacao ?? null,
          lucro: l.lucro_bruto_anunciado, lucro_fipe: l.lucro_bruto_na_fipe, custo_dia: l.custo_por_dia.total_dia,
          dias_ate_prejuizo: l.projecao.entra_no_prejuizo_em_dias, sugestao: l.sugestao_inicial,
        })),
        totais: ["preco", "custo_total", "lucro"],
      };
    }
    case "consulta_sql": {
      if (!sql) return recusa("entrada_invalida", "Informe o SQL em `sql` para a fonte consulta_sql.");
      if (!ctx.servicos?.sql) return recusa("sql_indisponivel", "Consulta SQL não está disponível neste canal.");
      try {
        const r = await ctx.servicos.sql(sql, { maxLinhas: EXPORT_SQL_MAX_LINHAS, maxBytes: EXPORT_SQL_MAX_BYTES });
        return {
          titulo: "NAVESA · Consulta",
          meta: `${metaFiltros({}, ctx)} · números brutos do banco (sql)${r.truncado ? ` · TRUNCADO em ${r.qt_linhas} linhas` : ""}`,
          aba: "Consulta",
          colunas: r.colunas.map((c) => col(c, c, "texto")),
          linhas: r.linhas,
        };
      } catch (err) {
        if (err instanceof ErroSql) return recusa(err.codigo, err.message);
        throw err;
      }
    }
  }
}

/** FROM/JOIN numa tabela de veículos (estoque) do catálogo de consulta_sql (alias/comentário não contam). */
const RE_TABELA_ESTOQUE = /\b(from|join)\s+("?public"?\.)?"?veiculos(_atual|_origem|_flags)?"?\b/i;

/**
 * Planilha de ESTOQUE só sai pelo relatorio_estoque (modelo do site, filtros da tela). Recusa a
 * fonte carros_parados e SQL que lê (FROM/JOIN) as tabelas de veículos; as análises (vendas, prejuízo) seguem.
 */
export function recusaPlanilhaEstoque(fonte: Fonte, sql: string | undefined): Recusa | null {
  const estoque = fonte === "carros_parados" || (fonte === "consulta_sql" && sql != null && RE_TABELA_ESTOQUE.test(sql));
  return estoque
    ? recusa(
      "use_relatorio_estoque",
      "Planilha de estoque só sai pelo relatorio_estoque (modelo do site, com os filtros da tela: pátio, loja, marca, " +
        "dias parado, ano, km…). Refaça com ele. Se o filtro pedido não existir lá, diga isso ao usuário em vez de gerar planilha crua.",
    )
    : null;
}

/** Nome amigável de arquivo (sem acento, sem caminho): só [a-z0-9-]. */
export function slugArquivo(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "planilha";
}

export const exportarPlanilha = definirTool({
  nome: "exportar_planilha",
  descricao:
    "Gera um arquivo XLSX (ou CSV) NO SERVIDOR para o usuário baixar, recalculando os dados sem limite de linhas. " +
    "fonte = vendas_periodo | carros_prejuizo_vendidos | carros_prejuizo_estoque (argumentos = os " +
    "MESMOS da ferramenta, sem `limite`) ou consulta_sql (passe o SQL em `sql`, até 50 mil linhas). NÃO serve para " +
    "planilha de estoque (lista de carros, parados, por pátio/loja/marca): isso é SEMPRE relatorio_estoque, e aqui é " +
    "recusado (fonte carros_parados ou SQL sobre veiculos). Você não digita " +
    "números nem nome de arquivo: o servidor gera tudo. A tela mostra o botão de download sozinha.",
  entrada: {
    fonte: z.enum(FONTES_EXPORTACAO),
    argumentos: z.record(z.string(), z.unknown()).optional().describe("Argumentos da ferramenta de origem (sem limite)."),
    sql: z.string().max(20_000).optional().describe("Só para fonte consulta_sql."),
    formato: z.enum(["xlsx", "csv"]).default("xlsx"),
    titulo: z.string().max(80).optional().describe("Título curto para o nome do arquivo (opcional)."),
  },
  async executar(args, ctx) {
    const salvar = ctx.servicos?.salvarArquivo;
    if (!salvar) return recusa("exportacao_indisponivel", "Exportação de arquivo não está disponível neste canal.");
    const proibida = recusaPlanilhaEstoque(args.fonte, args.sql);
    if (proibida) return proibida;
    let p: Planilha | Recusa;
    try {
      p = await montarPlanilha(args.fonte, args.argumentos, args.sql, ctx);
    } catch (err) {
      if (err instanceof ZodError) {
        return recusa("entrada_invalida", err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).slice(0, 5).join("; "));
      }
      throw err;
    }
    if ("erro" in p) return p;
    const conteudo = args.formato === "csv" ? gerarCsv(p) : await gerarXlsx(p);
    const info = await salvar({ nomeBase: slugArquivo(args.titulo ?? p.titulo.replace(/^NAVESA · /, "")), formato: args.formato, conteudo, linhas: p.linhas.length });
    ctx.servicos?.aoGerarArquivo?.(info);
    return {
      ok: true,
      arquivo: { nome: info.nome, formato: info.formato, linhas: info.linhas },
      totais: somarTotais(p),
      mensagem: "Arquivo pronto: a tela já mostra o botão de download. Não escreva link nem caminho.",
    };
  },
});
