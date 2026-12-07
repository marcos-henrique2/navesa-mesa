/**
 * descrever_dados e consulta_sql (doc cerebro-servidor §3, tools 8 e 9).
 */
import { z } from "zod";
import { definirTool } from "@cerebro/tools/definicao";
import { CATALOGO, EXEMPLOS_SQL } from "@cerebro/tools/catalogo-dados";
import { ErroSql, SQL_MAX_CHARS, SQL_MAX_LINHAS, SQL_TIMEOUT } from "@cerebro/data/sql-seguro";

export const descreverDados = definirTool({
  nome: "descrever_dados",
  descricao:
    "Catálogo das tabelas e colunas que a consulta_sql pode ler, com significado, unidades, armadilhas e exemplos. " +
    "Chame ANTES de escrever SQL. Sem `tabela`, lista todas.",
  entrada: {
    tabela: z.string().min(2).max(60).optional().describe("Nome da tabela/view para ver só ela."),
  },
  executar(args) {
    const alvo = args.tabela?.trim().toLowerCase();
    const tabelas = alvo ? CATALOGO.filter((t) => t.nome === alvo) : CATALOGO;
    if (tabelas.length === 0) {
      return { erro: "tabela_desconhecida", mensagem: `Tabela não liberada: ${args.tabela}`, disponiveis: CATALOGO.map((t) => t.nome) };
    }
    return {
      regras: [
        "Somente leitura: um único SELECT (ou WITH … SELECT).",
        `Tempo máximo ${SQL_TIMEOUT}; até ${SQL_MAX_LINHAS} linhas na resposta (para mais, exportar_planilha com fonte consulta_sql).`,
        "Margem e custo de venda: use vendas_periodo/carros_prejuizo (fórmula canônica). SQL é para contar, listar e explorar.",
        "Datas em timestamptz (UTC). Para dia/mês de Goiânia: (data_venda at time zone 'America/Sao_Paulo').",
        "Dados pessoais de cliente (nome, CPF/CNPJ) não existem para esta consulta.",
      ],
      tabelas: tabelas.map((t) => ({
        nome: t.nome,
        tipo: t.tipo,
        descricao: t.descricao,
        colunas: t.colunas,
        armadilhas: t.armadilhas ?? [],
      })),
      exemplos: args.tabela ? [] : EXEMPLOS_SQL,
    };
  },
});

export const consultaSql = definirTool({
  nome: "consulta_sql",
  descricao:
    "SQL SOMENTE LEITURA no banco da Navesa (um SELECT/WITH), para perguntas que as outras ferramentas não cobrem. " +
    `Limite ${SQL_TIMEOUT} e ${SQL_MAX_LINHAS} linhas. Veja descrever_dados antes. Não use para margem/custo de venda ` +
    "(use vendas_periodo/carros_prejuizo). O resultado vem marcado origem=sql_bruto.",
  entrada: {
    sql: z.string().min(1).max(SQL_MAX_CHARS).describe("Um único SELECT ou WITH … SELECT, sem ';' no meio."),
  },
  bruto: true,
  async executar(args, ctx) {
    const sql = ctx.servicos?.sql;
    if (!sql) return { erro: "sql_indisponivel", mensagem: "Consulta SQL não está disponível neste canal." };
    try {
      const r = await sql(args.sql);
      return {
        ...r,
        aviso: "Números brutos do banco. Margem/custo de venda oficiais: vendas_periodo/carros_prejuizo.",
      };
    } catch (err) {
      if (err instanceof ErroSql) return { erro: err.codigo, mensagem: err.message };
      throw err;
    }
  },
});
