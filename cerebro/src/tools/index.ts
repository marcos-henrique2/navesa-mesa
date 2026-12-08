import type { NomeTool } from "@cerebro/perfis";
import type { ToolNavesa } from "@cerebro/tools/definicao";
import { buscarVeiculo, carrosParados, resumoEstoque } from "@cerebro/tools/estoque";
import { vendasPeriodo } from "@cerebro/tools/vendas";
import { compararFipe } from "@cerebro/tools/fipe";
import { listarLojas, resumoExecutivo } from "@cerebro/tools/diagnostico";
import { consultaSql, descreverDados } from "@cerebro/tools/dados";
import { carrosPrejuizo } from "@cerebro/tools/prejuizo";
import { exportarPlanilha } from "@cerebro/tools/exportar";
import { relatorioEstoque } from "@cerebro/tools/relatorio-estoque";

export const TOOLS: Record<NomeTool, ToolNavesa> = {
  resumo_estoque: resumoEstoque,
  carros_parados: carrosParados,
  buscar_veiculo: buscarVeiculo,
  vendas_periodo: vendasPeriodo,
  comparar_fipe: compararFipe,
  resumo_executivo: resumoExecutivo,
  listar_lojas: listarLojas,
  descrever_dados: descreverDados,
  consulta_sql: consultaSql,
  carros_prejuizo: carrosPrejuizo,
  exportar_planilha: exportarPlanilha,
  relatorio_estoque: relatorioEstoque,
};

export type { ToolNavesa };
