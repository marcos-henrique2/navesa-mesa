/**
 * Catálogo das tabelas/colunas que a role `cerebro_leitor` enxerga (migrations 051/052/053/056),
 * com significado em pt-BR, unidades e armadilhas. Fonte de:
 *   - `descrever_dados` (o modelo lê antes de escrever SQL);
 *   - a allowlist de relações do `consulta_sql` (checada pelo EXPLAIN).
 *
 * Teste `catalogo × grants` (tests/sql.test.ts): toda coluna listada aqui em tabela com GRANT POR
 * COLUNA precisa estar na allowlist da 051, e toda tabela precisa ter GRANT. Coluna nova no
 * catálogo sem migration = teste vermelho (fail-closed).
 *
 * Fora de propósito: `custos_estoque_detalhado` (PDF manual de 21/10/2026, nunca mais
 * atualizado: o custo do estoque é o do sync NBS em `veiculos_atual.custo_*`).
 */

export type ColunaCatalogo = { nome: string; tipo: string; significado: string };

export type TabelaCatalogo = {
  nome: string;
  tipo: "tabela" | "view";
  descricao: string;
  /** Tabelas físicas que o EXPLAIN mostra quando a view é consultada. */
  base?: readonly string[];
  colunas: readonly ColunaCatalogo[];
  armadilhas?: readonly string[];
};

const c = (nome: string, tipo: string, significado: string): ColunaCatalogo => ({ nome, tipo, significado });

const COLUNAS_VEICULO: readonly ColunaCatalogo[] = [
  c("id", "bigint", "Id da linha (muda a cada snapshot)."),
  c("snapshot_id", "bigint", "Snapshot do estoque a que a linha pertence."),
  c("cod_empresa", "int", "Código da loja (ver tabela lojas)."),
  c("chassi", "text", "Chassi completo (identifica o carro)."),
  c("placa", "text", "Placa."),
  c("marca", "text", "Marca (FORD, GWM, RENAULT…), caixa alta."),
  c("modelo", "text", "Modelo/versão como no NBS."),
  c("ano_fabricacao", "int", "Ano de fabricação."),
  c("ano_modelo", "int", "Ano modelo."),
  c("cor_externa", "text", "Cor."),
  c("combustivel", "text", "Combustível."),
  c("km", "int", "Quilometragem."),
  c("patio", "text", "Pátio/situação física (PREPARAÇÃO, OFICINA…)."),
  c("descricao_situacao", "text", "Situação no NBS."),
  c("preco_venda", "numeric (R$)", "Preço anunciado (tabela de venda)."),
  c("valor_aquisicao", "numeric (R$)", "Custo de aquisição (nota de entrada). 'Estoque em R$' = soma disto."),
  c("custo_total", "numeric (R$)", "Custo total oficial NBS do carro HOJE (aquisição + floor plan + revisões + desp. gerais + impostos + comissões + ADM + acessórios − valoriza)."),
  c("dias_patio", "int", "Dias no pátio."),
  c("data_entrada", "timestamptz", "Data de entrada no estoque."),
  c("vendedor_recebeu", "text", "Vendedor que recebeu o carro."),
  c("cod_proposta", "text", "Proposta de venda aberta (carro reservado) quando preenchido."),
  c("valoriza", "numeric (R$)", "Ganhos indiretos/Valoriza (abate o custo)."),
  c("custo_impostos", "numeric (R$)", "Impostos acumulados."),
  c("custo_revisoes", "numeric (R$)", "Preparação/revisões/oficina."),
  c("custo_holdback", "numeric (R$)", "HoldBack (abatimento; hoje sempre 0)."),
  c("custo_acessorios", "numeric (R$)", "Acessórios."),
  c("custo_forplan", "numeric (R$)", "Floor plan acumulado (custo financeiro de manter o carro)."),
  c("custo_comissoes", "numeric (R$)", "Comissões já lançadas."),
  c("custo_despesas_gerais", "numeric (R$)", "Despesas gerais."),
  c("custo_adm", "numeric (R$)", "Despesas ADM (NULL = não apurado)."),
  c("consignado", "boolean", "Carro consignado (de terceiro, a loja vende por ele). Entra em custo/preço como os outros (065)."),
];

export const CATALOGO: readonly TabelaCatalogo[] = [
  {
    nome: "veiculos_atual",
    tipo: "view",
    descricao: "Estoque ATUAL: uma linha por carro do snapshot mais recente. Use esta, não `veiculos`.",
    base: ["veiculos", "estoque_snapshots"],
    colunas: COLUNAS_VEICULO,
    armadilhas: [
      "Inclui lojas ignoradas pelas telas (ex.: cod_empresa 29); as tools já as tiram.",
      "Margem/lucro de estoque: use a tool carros_prejuizo (custo_total oficial), não some colunas.",
    ],
  },
  {
    nome: "veiculos",
    tipo: "tabela",
    descricao: "HISTÓRICO de todos os snapshots do estoque (centenas de milhares de linhas). Só para evolução no tempo; filtre por chassi/snapshot_id.",
    colunas: COLUNAS_VEICULO,
    armadilhas: ["Sem filtro a consulta passa do tempo limite (8 s)."],
  },
  {
    nome: "veiculos_origem",
    tipo: "view",
    descricao: "Loja de ORIGEM de cada chassi (primeiro snapshot em que apareceu). Estoque próprio × repasse entre lojas.",
    base: ["veiculos_origem_cache"],
    colunas: COLUNAS_VEICULO.slice(0, 21),
  },
  {
    nome: "estoque_snapshots",
    tipo: "tabela",
    descricao: "Cada carga do estoque (sync NBS a cada 2 h).",
    colunas: [
      c("id", "bigint", "Id do snapshot."),
      c("arquivo_nome", "text", "Origem da carga."),
      c("data_geracao", "timestamptz", "Quando o estoque foi gerado."),
      c("total_veiculos", "int", "Carros no snapshot."),
      c("total_lojas", "int", "Lojas no snapshot."),
    ],
  },
  {
    nome: "vendas",
    tipo: "tabela",
    descricao: "Vendas de seminovos (NBS). Sem dados pessoais do cliente.",
    colunas: [
      c("id", "bigint", "Id."),
      c("chassi", "text", "Chassi."),
      c("placa", "text", "Placa (chave para custos_detalhados)."),
      c("modelo", "text", "Modelo."),
      c("marca", "text", "Marca."),
      c("ano_fabricacao", "int", "Ano de fabricação."),
      c("ano_modelo", "int", "Ano modelo."),
      c("cor_externa", "text", "Cor."),
      c("km", "int", "Km na venda."),
      c("cod_empresa", "int", "Loja que vendeu."),
      c("empresa_nome", "text", "Nome da loja."),
      c("patio", "text", "Pátio."),
      c("vendedor_codigo", "text", "Código do vendedor."),
      c("vendedor_nome", "text", "Vendedor."),
      c("vendedor_recebeu", "text", "Quem recebeu o carro."),
      c("cliente_tipo", "text", "PF/PJ (lojista)."),
      c("cliente_cidade", "text", "Cidade do cliente."),
      c("cliente_uf", "text", "UF do cliente."),
      c("data_venda", "timestamptz", "Data da venda."),
      c("data_faturamento", "timestamptz", "Data de faturamento."),
      c("data_entrada", "timestamptz", "Entrada do carro no estoque."),
      c("valor_venda", "numeric (R$)", "Valor de venda."),
      c("preco_venda_tabela", "numeric (R$)", "Preço de tabela no momento da venda (desconto = tabela − venda)."),
      c("total_nota_fabrica", "numeric (R$)", "Nota de entrada."),
      c("custo_floor_plan", "numeric (R$)", "Floor plan (planilha de vendas)."),
      c("custo_total_final", "numeric (R$)", "Custo consolidado da planilha de vendas (fallback quando não há custos_detalhados)."),
      c("despesas_gerais", "numeric (R$)", "Despesas gerais."),
      c("margem_pct", "numeric (%)", "Margem % da planilha NBS (NÃO é a margem real das telas)."),
      c("comissao_vendedor", "numeric (R$)", "Comissão do vendedor."),
      c("dias_estoque", "int", "Dias em estoque até vender."),
      c("placa_troca", "text", "Placa do carro dado na troca (vazio = sem troca)."),
      c("atualizado_em", "timestamptz", "Última atualização da linha."),
      c("financiado", "boolean", "Venda financiada."),
      c("financeira", "text", "Instituição financeira."),
      c("valoriza", "numeric (R$)", "Valoriza/ganhos indiretos."),
      c("consignado", "boolean", "Venda consignada (fica fora das margens nas telas)."),
    ],
    armadilhas: [
      "Margem REAL só pelas tools vendas_periodo/carros_prejuizo (fórmula canônica com custos_detalhados). A coluna margem_pct NÃO é a margem das telas.",
      "As telas tiram lojas ignoradas e tratam consignados à parte.",
    ],
  },
  {
    nome: "custos_detalhados",
    tipo: "tabela",
    descricao: "Relatório de custos NBS por placa vendida (fonte da margem oficial).",
    colunas: [
      c("placa", "text", "Placa (liga com vendas.placa)."),
      c("modelo", "text", "Modelo."),
      c("data_fatura", "timestamptz", "Data da fatura."),
      c("data_venda", "timestamptz", "Data da venda."),
      c("dias_patio", "int", "Dias de pátio."),
      c("nota_fabrica_taxa_icms", "numeric (R$)", "Entrada (nota + taxa ICMS)."),
      c("despesas_oficina", "numeric (R$)", "Preparação/oficina."),
      c("frete_icms_frete", "numeric (R$)", "Frete."),
      c("forplan", "numeric (R$)", "Floor plan."),
      c("impostos", "numeric (R$)", "Impostos."),
      c("comissoes", "numeric (R$)", "Comissões."),
      c("ganhos_indiretos", "numeric (R$)", "Ganhos indiretos (abatem o custo)."),
      c("adm", "numeric (R$)", "ADM."),
      c("despesas_gerais", "numeric (R$)", "Despesas gerais."),
      c("custo_total", "numeric (R$)", "Custo total oficial."),
      c("valor_vendido", "numeric (R$)", "Valor vendido."),
      c("margem_real", "numeric (R$)", "Margem do relatório."),
      c("margem_pct", "numeric (%)", "Margem % do relatório."),
      c("atualizado_em", "timestamptz", "Atualização."),
    ],
  },
  {
    nome: "fipe_batch",
    tipo: "tabela",
    descricao: "FIPE por chassi (lote automático + overrides manuais: versão escolhida no drawer ou valor digitado na grade do relatório).",
    colunas: [
      c("chassi", "text", "Chassi."),
      c("preco_fipe", "numeric (R$)", "Preço FIPE."),
      c("fipe_marca_cod", "text", "Código da marca."),
      c("fipe_marca_nome", "text", "Marca FIPE."),
      c("fipe_modelo_cod", "int", "Código do modelo."),
      c("fipe_modelo_nome", "text", "Modelo FIPE."),
      c("fipe_ano_cod", "text", "Código do ano."),
      c("fipe_ano_nome", "text", "Ano FIPE."),
      c(
        "score",
        "numeric",
        "Confiança do casamento NBS→FIPE: >= 0.6 confirmado (até ~1.1); abaixo de 0.6 não confirmado; " +
          "0 = revogado pelo sync (o matcher atual não sustenta mais o modelo); 1.5 = override manual (versão " +
          "escolhida no drawer, ou valor DIGITADO na grade — esse sem marca/modelo/ano/referência e com " +
          "fipe_modelo_nome 'Digitado por …'). Manual (>= 1.5) com preco_fipe > 0 é FIPE válida e o sync nunca o " +
          "sobrescreve; automático só conta com plausibilidade_verificada = true e referência preenchida.",
      ),
      c("plausibilidade_verificada", "boolean", "Passou na checagem de plausibilidade."),
      c("fipe_referencia", "text", "Mês de referência."),
      c("fipe_referencia_cod", "int", "Código da referência."),
      c("atualizado_em", "timestamptz", "Atualização."),
    ],
    armadilhas: [
      "Só use FIPE com score alto e referência preenchida, OU score >= 1.5 (manual, pode não ter referência); as tools comparar_fipe/carros_prejuizo já aplicam a regra das telas.",
    ],
  },
  {
    nome: "lojas",
    tipo: "tabela",
    descricao: "Cadastro de lojas.",
    colunas: [
      c("cod_empresa", "int", "Código."),
      c("nome", "text", "Nome."),
      c("cidade", "text", "Cidade."),
      c("ativo", "boolean", "Ativa."),
    ],
  },
  {
    nome: "cautelar",
    tipo: "tabela",
    descricao: "Status do laudo cautelar por chassi.",
    colunas: [
      c("chassi", "text", "Chassi."),
      c("status", "text", "aprovado/reprovado/…"),
      c("atualizado_em", "timestamptz", "Atualização."),
    ],
  },
  {
    nome: "veiculos_flags",
    tipo: "tabela",
    descricao: "Marcações manuais por chassi.",
    colunas: [
      c("chassi", "text", "Chassi."),
      c("em_promocao", "boolean", "Em promoção."),
      c("brinde_acessorios", "boolean", "Tem brinde de acessórios."),
      c("atualizado_em", "timestamptz", "Atualização."),
    ],
  },
  {
    nome: "sync_log",
    tipo: "tabela",
    descricao: "Execuções do sync NBS → banco.",
    colunas: [
      c("id", "bigint", "Id."),
      c("fonte", "text", "veiculos, vendas, custos…"),
      c("iniciado_em", "timestamptz", "Início."),
      c("finalizado_em", "timestamptz", "Fim."),
      c("status", "text", "sucesso/erro."),
      c("linhas_lidas", "int", "Linhas lidas."),
      c("linhas_gravadas", "int", "Linhas gravadas."),
      c("duracao_ms", "int", "Duração."),
    ],
  },
];

/** Relações físicas (como aparecem no EXPLAIN) que o `consulta_sql` aceita. */
export function relacoesPermitidas(): Set<string> {
  const s = new Set<string>();
  for (const t of CATALOGO) {
    if (t.tipo === "view") for (const b of t.base ?? []) s.add(b);
    s.add(t.nome);
  }
  return s;
}

export const EXEMPLOS_SQL: readonly { pergunta: string; sql: string }[] = [
  {
    pergunta: "Quantos carros por loja no estoque atual?",
    sql: "select l.nome, count(*) as carros from veiculos_atual v left join lojas l on l.cod_empresa = v.cod_empresa group by l.nome order by carros desc",
  },
  {
    pergunta: "Vendas por tipo de cliente em novembro/2026",
    sql: "select cliente_tipo, count(*) as qt, sum(valor_venda) as faturamento from vendas where data_venda >= '2026-11-01' and data_venda < '2026-12-01' group by cliente_tipo",
  },
  {
    pergunta: "Financiadas por financeira no ano",
    sql: "select financeira, count(*) from vendas where financiado and data_venda >= '2026-01-01' group by financeira order by 2 desc",
  },
];
