/**
 * Tipos de dados dos parsers NBS, sem dependência de npm (xlsx, pdfjs-dist).
 * Os parsers re-exportam daqui, então `@/lib/parsers/nbs-*` continua valendo no app;
 * código que só precisa do TIPO (analytics, mappers, cérebro) importa deste módulo,
 * pra que o typecheck do cérebro (só cerebro/node_modules) não arraste xlsx/pdfjs.
 */

// ─── nbs-xlsx ─────────────────────────────────────────────────

export type VeiculoParsed = {
  cod_empresa: number;
  chassi: string;
  placa: string;
  marca: string | null;
  modelo: string;
  ano_fabricacao: number | null;
  ano_modelo: number | null;
  cor_externa: string | null;
  combustivel: string | null;
  km: number | null;
  patio: string;
  descricao_situacao: string | null;
  preco_venda: number | null;
  valor_aquisicao: number | null;
  custo_total: number | null;
  dias_patio: number | null;
  data_entrada: Date | null;
  vendedor_recebeu: string | null;
  /** Cód. Proposta Internet (col 310). Preenchido = carro tem proposta/reserva ativa. */
  cod_proposta: string | null;
  /**
   * "Valoriza"/Ganhos Indiretos (todos os CODIGO_CUSTO com
   * NBS.CUSTOS_ESPECIFICOS.TIPO = 11 em NBS.VEICULOS_CUSTOS_ESPECIFICOS —
   * mesma coluna "Ganhos Indiretos" do relatório NBS "Custos de Veículos em
   * Estoque" —, somados por chassi_resumido+loja atual — ver
   * scripts/sync-nbs/valoriza.ts). Sempre
   * `number`, nunca `null`: ausência de bônus é um fato conhecido (zero), não
   * "não sabemos". Só o sync Oracle preenche o valor real; o parser manual de
   * XLSX (parseNbsXlsx) não tem acesso a essa tabela e grava sempre 0.
   */
  valoriza: number;
  /**
   * Categorias do relatório nativo NBS "Custos de Veículos em Estoque" (ver
   * scripts/sync-nbs/custos-estoque-detalhado.ts e migrations 040/048).
   * Mesmo contrato de `valoriza`: sempre `number`, nunca `null` — ausência de
   * custo lançado naquela categoria é fato conhecido (zero). Só o sync
   * Oracle preenche o valor real; o parser manual de XLSX grava sempre 0.
   *
   * NOTA: `custo_adm` (coluna NULLABLE SEM DEFAULT no banco) NÃO tem
   * CODIGO_CUSTO/TIPO mapeado (provável rateio calculado pelo motor do
   * relatório NBS, fora de escopo) — por isso NENHUM sync/parser escreve
   * valor nela (`toRow()` em `lib/data/veiculos.ts` omite de propósito,
   * deixando o Postgres gravar NULL). O campo abaixo é só de LEITURA
   * (export/exibição): `fromRow()` lê o que já está no banco (sempre NULL
   * hoje) sem jamais inventar um 0. Nunca tornar esse campo `number`
   * obrigatório — isso apagaria a distinção "não apurado".
   *
   * `custo_despesas_gerais` DEIXOU de ser "não apurado" em 07/10/2026
   * (migration 048): agora tem fonte automática real — SUM(VALOR_FINAL) de
   * NBS.VEICULOS_CUSTOS_ESPECIFICOS cujo CODIGO_CUSTO tem TIPO=9 em
   * NBS.CUSTOS_ESPECIFICOS (validado 99,3%, 426/429 veículos reais) — por
   * isso virou `number` obrigatório, mesmo padrão computado das demais.
   */
  custo_impostos: number;
  custo_revisoes: number;
  custo_holdback: number;
  custo_acessorios: number;
  custo_forplan: number;
  custo_comissoes: number;
  custo_despesas_gerais: number;
  /** Só leitura — ver NOTA acima. Sempre `null` até existir fórmula de cálculo. */
  custo_adm?: number | null;
  /**
   * Carro consignado (NBS.VEICULOS: NOVO_USADO='C' e CONSIGNATO='S'), migration 065. Entra em
   * custo, preço e relatórios como os demais; a tela de Estoque mostra selo e filtro. O parser
   * manual de XLSX não tem a coluna e grava sempre `false`.
   */
  consignado: boolean;
};

export type SnapshotMeta = {
  arquivo_nome: string;
  data_geracao: Date | null;
  total_veiculos: number;
  total_lojas: number;
};

export type LojaParsed = {
  cod_empresa: number;
  nome: string;
};

export type ParseResult = {
  meta: SnapshotMeta;
  veiculos: VeiculoParsed[];
  lojas: LojaParsed[];
  warnings: string[];
};

// ─── nbs-vendas-xlsx ──────────────────────────────────────────

export type VendaParsed = {
  // Identidade
  chassi: string;
  placa: string;
  modelo: string;
  marca: string | null;
  ano_fabricacao: number | null;
  ano_modelo: number | null;
  cor_externa: string | null;
  renavam: string | null;
  km: number | null;

  // Loja
  cod_empresa: number;
  empresa_nome: string | null;
  patio: string | null;

  // Vendedor
  vendedor_codigo: string | null;
  vendedor_nome: string | null;
  vendedor_cpf: string | null;
  vendedor_recebeu: string | null;

  // Cliente
  cliente_codigo: string | null;
  cliente_nome: string;
  cliente_tipo: "PF" | "PJ" | null;
  cliente_cidade: string | null;
  cliente_uf: string | null;
  /**
   * Marcador do mapper (`vendaFromRow`): a linha veio SEM as colunas PII de cliente
   * (role `cerebro_leitor`, migration 051), então `cliente_nome` é placeholder e a
   * venda não identifica cliente. Nunca presente no app web (que lê PII) nem no parser.
   * Análises que agrupam por cliente (ex.: `clientesRecorrentes`) ignoram essas vendas.
   */
  cliente_pii_ausente?: true;

  // Datas
  data_venda: Date | null;
  data_faturamento: Date | null;
  data_entrada: Date | null;

  // Financeiro
  valor_venda: number | null;
  preco_venda_tabela: number | null;
  total_nota_fabrica: number | null;
  custo_floor_plan: number | null;
  custo_total_final: number | null;
  despesas_gerais: number | null;
  margem_pct: number | null;
  comissao_vendedor: number | null;

  // Giro / troca
  dias_estoque: number | null;
  placa_troca: string | null;

  // Financiamento
  financiado: boolean | null;
  financeira: string | null;

  /**
   * "Valoriza"/Ganhos Indiretos (todos os CODIGO_CUSTO com
   * NBS.CUSTOS_ESPECIFICOS.TIPO = 11 em NBS.VEICULOS_CUSTOS_ESPECIFICOS —
   * mesma coluna "Ganhos Indiretos" do relatório NBS "Custos de Veículos em
   * Estoque" —, somados por chassi_resumido+loja atual — ver
   * scripts/sync-nbs/valoriza.ts). Sempre
   * `number`, nunca `null`: ausência de bônus é um fato conhecido (zero), não
   * "não sabemos". Só o sync Oracle preenche o valor real; o parser manual de
   * XLSX (parseNbsVendasXlsx) não tem acesso a essa tabela e grava sempre 0.
   */
  valoriza: number;

  /**
   * Venda de veículo consignado (NBS.VEICULOS.CONSIGNATO = 'S'/'N', já vem
   * de graça no `v.*` do SELECT de sync-vendas.ts — não precisou de JOIN
   * nem de coluna extra). Sempre `boolean`, nunca `null`: dentro da janela
   * de 90 dias realmente sincronizada, CONSIGNATO só veio 'S' ou 'N'
   * (1.084 vendas validadas, 0 nulos/vazios — validado também em 365 dias,
   * 4.062 vendas) — ausência tratada como `false` (fato conhecido "não é
   * consignado"), igual à lógica já usada em CONSIGNATO='N' no filtro de
   * estoque (sync-veiculos.ts).
   *
   * ACHADO IMPORTANTE (validado contra o Oracle real em 02/10/2026): vendas
   * de consignado usam NOVO_USADO='C' em NBS.VEICULOS, NÃO 'U'. O filtro
   * atual de vendas (FILTRO_VENDAS em sync-vendas.ts) exige
   * `NOVO_USADO = 'U'`, então HOJE este campo sempre vem `false` pra toda
   * venda sincronizada — nenhuma venda com CONSIGNATO='S' passa pelo filtro
   * atual (confirmado: 0 de 1.084 em 90 dias, 0 de 4.062 em 365 dias).
   * Pra habilitar de fato o bloco "COM CONSIGNADOS" do relatório
   * (comparado ao original feito à mão), seria necessário expandir
   * FILTRO_VENDAS pra incluir NOVO_USADO='C' também — decisão arquitetural
   * fora do escopo desta migration (ver @aria-architect: shape do JOIN,
   * campos financeiros, sanidade de contagem podem diferir pra 'C').
   *
   * Parser manual de XLSX (parseNbsVendasXlsx) não tem coluna "Consignado"
   * no relatório "vendidos.xlsx" — grava sempre `false` (mesma limitação de
   * escopo: o XLSX manual também só traz Tipo="Usado", nunca consignados).
   */
  consignado: boolean;
};

export type VendasSnapshotMeta = {
  arquivo_nome: string;
  data_geracao: Date | null;
  total_vendas: number;
  total_lojas: number;
  total_vendedores: number;
  periodo_inicio: Date | null;
  periodo_fim: Date | null;
};

export type VendasParseResult = {
  meta: VendasSnapshotMeta;
  vendas: VendaParsed[];
  warnings: string[];
};

// ─── nbs-custos-xls ───────────────────────────────────────────

/**
 * Custos detalhados de UMA venda, vindos do "Relatório de Custos" do NBS.
 * Estrutura validada com relatório de seminovos: 18 colunas, header na linha 5.
 */
export type CustoDetalhado = {
  modelo: string;
  placa: string;
  data_fatura: Date | null;
  data_venda: Date | null;
  dias_patio: number | null;

  // Componentes do custo (já líquidos quando aplicável)
  nota_fabrica_taxa_icms: number;  // [05] aquisição líquida de ICMS
  despesas_oficina: number;         // [06]
  frete_icms_frete: number;         // [07]
  forplan: number;                  // [08]
  impostos: number;                 // [09] PIS + COFINS + ICMS consolidados
  comissoes: number;                // [10]
  ganhos_indiretos: number;         // [11] Bônus de fábrica + Valorização (REDUZ custo)
  adm: number;                      // [12]
  despesas_gerais: number;          // [13]

  // Consolidado oficial NBS
  custo_total: number;              // [14]
  valor_vendido: number;            // [15]
  margem_real: number;              // [16]
  margem_pct: number;               // [17]
};

export type CustosMeta = {
  arquivo_nome: string;
  periodo: string | null;
  data_geracao: Date | null;
  total_vendas: number;
  loja_principal: string | null;
};

export type CustosParseResult = {
  meta: CustosMeta;
  custos: CustoDetalhado[];
  warnings: string[];
};

// ─── nbs-custos-estoque-pdf ───────────────────────────────────

export type CustoEstoqueDetalhado = {
  placa: string;
  modelo: string;
  dias_patio: number;
  nota_fabrica: number;
  revisoes: number;
  forplan: number;
  holdback: number;
  acessorios: number;
  adm: number;
  impostos: number;
  comissoes: number;
  desp_gerais: number;
  custo_total: number;
  tabela: number;        // preço de venda tabela
  lucro_bruto: number;
  bonus: number;
  ganhos_indiretos: number;
};

export type CustosEstoquePdfMeta = {
  arquivo_nome: string;
  empresa: string;        // ex: "NAVESA"
  filial: string;         // ex: "02 NAVESA FORD AEROPORTO"
  cod_empresa: number | null; // extraído do prefixo da filial (ex: 2); null = não apurado (NUNCA gravar 0 como valor real)
  data_impressao: Date | null;
  total_veiculos: number;
};

export type CustosEstoquePdfResult = {
  meta: CustosEstoquePdfMeta;
  itens: CustoEstoqueDetalhado[];
  warnings: string[];
};
