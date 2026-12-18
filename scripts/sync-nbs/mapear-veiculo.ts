import { normalizarCorNbs } from "@/lib/cores-nbs";
export { MAPA_COR } from "@/lib/cores-nbs";
import type { VeiculoParsed } from "../../src/lib/parsers/nbs-xlsx";
import { parseAnoModelo } from "../../src/lib/parsers/ano-modelo";
import { buscarValoriza } from "./valoriza";
import { buscarCustoDetalhado, type CategoriaCustoDetalhado, type MapasCustosDetalhados } from "./custos-estoque-detalhado";

/**
 * Mapeamento campo canônico (VeiculoParsed) -> candidatos de nome de coluna no
 * Oracle NBS.VEICULOS, em ordem de prioridade.
 *
 * CONFIRMADOS pela investigação anterior (não são chute):
 *   - COD_EMPRESA, COD_EMPRESA_ATUAL (filtro de loja atual)
 *   - DATA_VENDA (filtro de "em estoque")
 *
 * Os demais são a MELHOR HIPÓTESE seguindo a convenção de nomes já confirmada
 * nesse schema (nomes descritivos, sem abreviação agressiva). Precisam ser
 * validados contra os nomes REAIS assim que a conexão rodar de verdade — o
 * `mapearVeiculo` abaixo não falha se um candidato não existir: ele tenta o
 * próximo da lista e, se nenhum bater, devolve null e registra em `warnings`
 * (campo de saída de `mapearVeiculos`) qual campo canônico ficou sem fonte.
 * Isso deixa a amostra impressa pela Fase 0 já mostrar exatamente o que
 * precisa de ajuste no próximo round, em vez de travar a query inteira com
 * ORA-00904 (coluna inexistente).
 */
const CANDIDATOS: Record<keyof VeiculoParsed, string[]> = {
  cod_empresa: ["COD_EMPRESA"],
  chassi: ["CHASSI", "CHASSI_COMPLETO", "NUM_CHASSI"],
  placa: ["PLACA", "PLACA_USADO"],
  // JOIN_MARCA/JOIN_MODELO vêm do LEFT JOIN em sync-veiculos.ts
  // (NBS.PRODUTOS_MODELOS + NBS.PRODUTOS + NBS.MARCAS, chave composta
  // COD_PRODUTO+COD_MODELO) — confirmado empiricamente, prioridade sobre
  // qualquer coluna de texto direta que nunca bateu em NBS.VEICULOS.
  marca: ["JOIN_MARCA", "MARCA", "DESCRICAO_MARCA", "NOME_MARCA"],
  modelo: ["JOIN_MODELO", "MODELO", "DESCRICAO_MODELO", "NOME_MODELO"],
  // NBS.VEICULOS.ANO_MODELO é VARCHAR2 no formato "AA/AA" (ex: "12/13" =
  // fabricação 2012, modelo 2013) — não existe coluna separada de
  // fabricação. ano_fabricacao E ano_modelo são derivados desse mesmo campo
  // via parseAnoModelo() (ver mapearVeiculo abaixo); a lista abaixo continua
  // documentando os candidatos de coluna canônicos pra ambos.
  ano_fabricacao: ["ANO_FABRICACAO", "ANO_FAB"],
  ano_modelo: ["ANO_MODELO", "ANO_MOD"],
  // COR_EXTERNA em NBS.VEICULOS é só um código numérico (ex: 888, 151662) —
  // não existe tabela de lookup "nome da cor" acessível no schema Oracle
  // usado por esse sync (confirmado via ALL_TABLES LIKE '%COR%', vazio). O
  // valor bruto é traduzido pra nome legível via normalizarCorNbs em mapearVeiculo()
  // abaixo, mesmo padrão de COD_PATIO/MAPA_PATIO.
  cor_externa: ["COR_EXTERNA"],
  combustivel: ["COD_COMBUSTIVEL", "COMBUSTIVEL"],
  km: ["KM", "KM_ATUAL", "QUILOMETRAGEM", "KM_USADO"],
  // PATIO/DESCRICAO_PATIO não existem de verdade em NBS.VEICULOS (só
  // COD_PATIO resolve) — o valor bruto de COD_PATIO é traduzido pra nome
  // legível via MAPA_PATIO em mapearVeiculo() abaixo.
  patio: ["COD_PATIO"],
  descricao_situacao: ["DESCRICAO_SITUACAO", "SITUACAO", "COD_SITUACAO"],
  // PRECO_VENDA/VALOR_VENDA não existem de verdade em NBS.VEICULOS
  // (confirmado via ALL_TAB_COLUMNS) — a coluna certa é PRECO_TABELA,
  // validada com 100% de cobertura no estoque atual (1.114/1.114 veículos).
  preco_venda: ["PRECO_TABELA"],
  valor_aquisicao: ["TOTAL_NOTA_FABRICA", "VALOR_AQUISICAO"],
  custo_total: ["CUSTO_TOTAL", "CUSTO_TOTAL_FINAL"],
  // custo_forplan/custo_holdback: ATUALIZADO 05/10/2026 — são colunas
  // DIRETAS em NBS.VEICULOS (confirmado batendo ao centavo contra o
  // relatório nativo PDF "Custos de Veículos em Estoque" em 3 veículos, ver
  // supabase/migrations/043_corrige_fonte_forplan_holdback.sql), NÃO um
  // CODIGO_CUSTO em NBS.VEICULOS_CUSTOS_ESPECIFICOS como as outras 4
  // categorias abaixo. Mesmo padrão de custo_total: candidato de coluna
  // direta, não busca em Map. Ausência de valor (NULL, carro sem fechamento
  // de forplan ainda) cai pro ?? 0 em mapearVeiculo() — mesmo contrato
  // "zero = fato conhecido" das outras categorias.
  custo_forplan: ["CUSTO_FORPLAN_FINAL"],
  custo_holdback: ["HOLD_BACK_FINAL"],
  // DIAS_PATIO/DPT NÃO existem em NBS.VEICULOS (confirmado via
  // ALL_TAB_COLUMNS) — existiam só no Excel manual antigo, como valor
  // pré-calculado pelo próprio NBS. Dias de pátio = dias desde a entrada do
  // carro em qualquer loja (confirmado com o Marcos), então é derivado de
  // DATA_ENTRADA (ver mapearVeiculo abaixo), sem coluna própria — mesma
  // lógica de dias_estoque em mapear-venda.ts.
  dias_patio: [],
  data_entrada: ["DATA_ENTRADA"],
  // VENDEDOR_QUE_RECEBEU confirmado contra o Oracle real (não estava na
  // lista original de candidatos).
  vendedor_recebeu: ["VENDEDOR_QUE_RECEBEU", "VENDEDOR_RECEBEU", "COD_VENDEDOR_RECEBEU"],
  // COD_PROPOSTA_INTERNET é a ÚNICA coluna certa aqui — confirmado contra o
  // Oracle real (bug de produção, 26/09/2026): COD_PROPOSTA é um campo
  // DIFERENTE (não sinônimo), que usa "0" como valor vazio em vez de NULL.
  // Misturar os dois nessa lista fazia achaColuna() cair pro COD_PROPOSTA
  // sempre que COD_PROPOSTA_INTERNET era NULL (maioria dos casos), e
  // asStr(0) -> "0" passava em `!= null` em estaReservado() — quase todo
  // veículo em estoque aparecia como RESERVADO na tela. Nunca reintroduzir
  // COD_PROPOSTA aqui.
  cod_proposta: ["COD_PROPOSTA_INTERNET"],
  // valoriza é derivado (busca em mapaValoriza por CHASSI_RESUMIDO+LOJA_ATUAL,
  // ver mapearVeiculo abaixo) — sem coluna própria em NBS.VEICULOS.
  valoriza: [],
  // custo_impostos/revisoes/acessorios/comissoes/despesas_gerais são
  // derivados (busca em mapasCustosDetalhados por CHASSI_RESUMIDO+LOJA_ATUAL,
  // mesmo padrão de valoriza acima, ver custos-estoque-detalhado.ts) — sem
  // coluna própria em NBS.VEICULOS. custo_forplan/custo_holdback NÃO entram
  // aqui (têm coluna própria, ver CANDIDATOS acima) — ver nota 05/10/2026.
  // custo_despesas_gerais entrou nesse padrão em 07/10/2026 (migration 048,
  // antes era TIPO=9/subquery em vez de lista fixa de CODIGO_CUSTO, mas o
  // resultado chega aqui do mesmo jeito: um Map pronto em
  // mapasCustosDetalhados.custo_despesas_gerais).
  custo_impostos: [],
  custo_revisoes: [],
  custo_acessorios: [],
  custo_comissoes: [],
  custo_despesas_gerais: [],
  // custo_adm existe em VeiculoParsed só pra LEITURA (export/exibição — ver
  // nota em nbs-xlsx.ts). Sem CODIGO_CUSTO/TIPO mapeado, este sync nunca
  // escreve valor nela: fica de fora de `mapearVeiculo()` de propósito e o
  // Postgres grava/mantém NULL.
  custo_adm: [],
  // CONSIGNATO ('S'/'N') é lido direto da row em mapearVeiculo() — sempre vem no `v.*` e o
  // FILTRO_ESTOQUE já garante 'S' só com NOVO_USADO='C' (ver sync-veiculos.ts, 065).
  consignado: [],
};

/**
 * Colunas que são join opcional (loja atual, cor/combustível resolvidos) ou
 * campos derivados sem coluna própria — não fazem parte do VeiculoParsed cru,
 * então a ausência de coluna correspondente não é reportada em camposSemFonte.
 */
const CAMPOS_COMPUTADOS = new Set([
  "loja_atual",
  "dias_patio",
  "valoriza",
  "custo_impostos",
  "custo_revisoes",
  "custo_acessorios",
  "custo_comissoes",
  "custo_despesas_gerais",
]);

/**
 * Mapa estático COD_PATIO (Oracle) -> nome legível do pátio.
 *
 * Origem: NBS.VEICULOS só tem COD_PATIO (numérico); não existe tabela de
 * lookup "nome do pátio" acessível no schema Oracle usado por esse sync
 * (usuário `comissao`) — confirmado investigando ALL_TABLES. O Excel manual
 * antigo trazia o nome em texto, vindo de algum processo interno do NBS sem
 * acesso direto via Oracle.
 *
 * Esse mapa foi construído cruzando um export manual real do estoque (com o
 * nome do pátio em texto) com os COD_PATIO correspondentes no Oracle pros
 * MESMOS veículos, por placa. Bateu 1.090 de 1.133 veículos (96% de match) —
 * validado em 30/09/2026.
 *
 * Se aparecer um COD_PATIO que não está aqui (loja nova, por exemplo),
 * mapearVeiculo() cai pro fallback "Pátio <código> (não mapeado)" e
 * mapearVeiculos() reporta em `warnings` — adicione a entrada aqui quando
 * isso acontecer.
 */
export const MAPA_PATIO: Record<string, string> = {
  "5": "AEROPORTO",
  "11": "TRÂNSITO (LOCAL)",
  "17": "CIAASA",
  "21": "ANÁPOLIS",
  "57": "POLARIS",
  "69": "APARECIDA DE GOIÂNIA",
  "76": "T-63",
  "152": "PREPARAÇÃO",
  "159": "GWM RIO VERDE",
  "160": "GWM ANÁPOLIS",
  "161": "GWM RIO VERDE",
  "162": "GWM ANÁPOLIS",
  "163": "CG VU",
  "172": "GAC",
  "173": "GEELY",
  "177": "PENDÊNCIA DOCUMENTAÇÃO",
  "178": "NAVESA NORTE (PORANGATU)",
  "180": "PORANGATU",
  "4": "CAMINHÕES GOIÂNIA",
  "54": "AEROPORTO/ACESSÓRIO",
  "79": "PRO+",
  "111": "OFICINA NAVESA AEROPORTO",
  "139": "AUTO HALL",
  "140": "PÁTIO VALCIMAR",
  "153": "GWM GOIÂNIA",
};


export type LookupsVeiculo = {
  /** COD_MODELO (ou equivalente) -> descrição do modelo, via NBS.PRODUTOS_MODELOS (se existir). */
  modeloPorCodigo?: Map<string, string>;
  /** código numérico de combustível -> descrição, se existir tabela de domínio. */
  combustivelPorCodigo?: Map<string, string>;
  /**
   * chassi_resumido+loja_atual -> soma de bônus/valoriza, construído por
   * carregarMapaValoriza() (ver valoriza.ts) a partir de
   * NBS.VEICULOS_CUSTOS_ESPECIFICOS. Ausente = tratado como Map vazio
   * (buscarValoriza devolve 0 pra tudo).
   */
  mapaValoriza?: Map<string, number>;
  /**
   * chassi_resumido+loja_atual -> soma de VALOR_FINAL por categoria (5
   * categorias do relatório "Custos de Veículos em Estoque"), construído por
   * carregarMapasCustosDetalhados() (ver custos-estoque-detalhado.ts).
   * Ausente = tratado como Map vazio por categoria (buscarCustoDetalhado
   * devolve 0 pra tudo).
   */
  mapasCustosDetalhados?: MapasCustosDetalhados;
};

function achaColuna(row: Record<string, unknown>, candidatos: string[]): { valor: unknown; coluna: string } | null {
  for (const c of candidatos) {
    if (Object.prototype.hasOwnProperty.call(row, c) && row[c] !== null && row[c] !== undefined) {
      return { valor: row[c], coluna: c };
    }
  }
  return null;
}

function asStr(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
}

/**
 * Chassi de uma linha crua de NBS.VEICULOS, EXATAMENTE como vai para `veiculos.chassi`
 * (mesmos candidatos + trim). Reusado pelo passo do RENAVAM (renavam.ts) para gravar a mesma chave.
 */
export function chassiDaLinha(row: Record<string, unknown>): string {
  return asStr(achaColuna(row, CANDIDATOS.chassi)?.valor) ?? "";
}

function asNum(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function asInt(v: unknown): number | null {
  const n = asNum(v);
  return n === null ? null : Math.trunc(n);
}

/**
 * Parser dedicado pra códigos onde `0` é usado pelo Oracle como "sem valor"
 * (em vez de NULL) — caso confirmado de COD_PROPOSTA_INTERNET (~25 veículos
 * em estoque têm 0 em vez de NULL). Diferente de asStr(), que só trata
 * null/undefined/string vazia como ausência de valor.
 */
function asStrCodigoPositivo(v: unknown): string | null {
  const n = asNum(v);
  if (n !== null) return n === 0 ? null : asStr(v);
  return asStr(v);
}

function asDate(v: unknown): Date | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  const s = asStr(v);
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

export type ResultadoMapeamentoVeiculo = {
  veiculo: VeiculoParsed;
  /** campos canônicos que não bateram com nenhum candidato de coluna na row */
  camposSemFonte: string[];
};

/**
 * Mapeia uma row crua do Oracle (chaves = nomes de coluna, como devolvidas por
 * node-oracledb no modo OUT_FORMAT_OBJECT) para VeiculoParsed.
 */
export function mapearVeiculo(row: Record<string, unknown>, lookups: LookupsVeiculo = {}): ResultadoMapeamentoVeiculo {
  const camposSemFonte: string[] = [];
  const get = (campo: keyof VeiculoParsed) => {
    const achado = achaColuna(row, CANDIDATOS[campo]);
    if (!achado && !CAMPOS_COMPUTADOS.has(campo)) camposSemFonte.push(campo);
    return achado?.valor ?? null;
  };

  const codComb = asStr(get("combustivel"));
  const combustivel = (codComb && lookups.combustivelPorCodigo?.get(codComb)) ?? codComb;

  // ano_fabricacao/ano_modelo vêm do MESMO campo bruto ("AA/AA") — ver
  // comentário em CANDIDATOS.ano_modelo. Não usa get() porque um único campo
  // bruto alimenta os dois campos canônicos.
  const anoModeloAchado = achaColuna(row, CANDIDATOS.ano_modelo);
  if (!anoModeloAchado) camposSemFonte.push("ano_fabricacao", "ano_modelo");
  const { fab: ano_fabricacao, mod: ano_modelo } = parseAnoModelo(anoModeloAchado?.valor);

  // dias_patio = dias desde a entrada do carro em qualquer loja (definição de
  // negócio confirmada) = hoje - data_entrada, em dias corridos. Não existe
  // coluna DIAS_PATIO/DPT em NBS.VEICULOS (só existia no Excel manual antigo,
  // pré-calculada pelo NBS) — mesma lógica de dias_estoque em
  // mapear-venda.ts, mas com "hoje" no lugar de data_venda porque o veículo
  // ainda está em estoque. Sem data_entrada, não dá pra calcular.
  //
  // FUSO: DATA_ENTRADA é DATE do Oracle (sem fuso). O node-oracledb devolve DATE como `Date` montado
  // no fuso LOCAL do processo, e `asDate` o usa como está. Ou seja, o instante gravado em
  // `veiculos.data_entrada` (timestamptz) só é correto se o sync rodar com TZ = America/Sao_Paulo
  // (o servidor da Navesa roda assim: entradas à meia-noite aparecem como 03:00Z no banco). Rodar o
  // sync em outro TZ (ex.: CI em UTC) deslocaria as datas em horas e pode mudar o dia. Os leitores
  // (filtro de data de entrada, `diaBrt`) convertem o instante para America/Sao_Paulo.
  const data_entrada = asDate(get("data_entrada"));
  const dias_patio = data_entrada ? Math.floor((Date.now() - data_entrada.getTime()) / 86_400_000) : null;

  // patio = nome legível traduzido de COD_PATIO via MAPA_PATIO (ver
  // comentário acima). Código desconhecido não trava o sync: cai pro
  // fallback "Pátio <código> (não mapeado)" e é reportado em `warnings` de
  // mapearVeiculos(), pra não mostrar código cru silenciosamente pra sempre.
  const codigoPatio = asStr(get("patio"));
  let patio = "";
  if (codigoPatio) {
    const nomePatio = MAPA_PATIO[codigoPatio];
    if (nomePatio) {
      patio = nomePatio;
    } else {
      patio = `Pátio ${codigoPatio} (não mapeado)`;
      camposSemFonte.push(`patio_nao_mapeado:${codigoPatio}`);
    }
  }

  // cor_externa = nome legível traduzido de COR_EXTERNA via normalizarCorNbs (mapa compartilhado
  // em src/lib/cores-nbs.ts). Código desconhecido não trava o sync: cai pro
  // fallback "Cor <código> (não mapeada)" e é reportado em `warnings` de
  // mapearVeiculos(), pra não mostrar código cru silenciosamente pra sempre.
  const codigoCor = asStr(get("cor_externa"));
  let cor_externa: string | null = null;
  if (codigoCor) {
    const nomeCor = normalizarCorNbs(codigoCor);
    if (nomeCor) {
      cor_externa = nomeCor;
    } else {
      cor_externa = `Cor ${codigoCor} (não mapeada)`;
      camposSemFonte.push(`cor_nao_mapeada:${codigoCor}`);
    }
  }

  // valoriza = busca no Map (chassi_resumido + loja atual) construído por
  // carregarMapaValoriza() (ver valoriza.ts). CHASSI_RESUMIDO e LOJA_ATUAL
  // (alias COALESCE(NULLIF(COD_EMPRESA_ATUAL,0), COD_EMPRESA), ver
  // SQL_SELECT_VEICULOS em sync-veiculos.ts) vêm direto da row crua — não
  // usa get()/CANDIDATOS porque é chave de junção, não campo de saída.
  const chassiResumido = asStr(row["CHASSI_RESUMIDO"]);
  const lojaAtual = asInt(row["LOJA_ATUAL"]);
  const valoriza = buscarValoriza(lookups.mapaValoriza ?? new Map(), chassiResumido, lojaAtual);

  // custo_impostos/revisoes/acessorios/comissoes/despesas_gerais = busca no
  // Map de cada categoria (mesma chave chassi_resumido+loja_atual de valoriza
  // acima, ver custos-estoque-detalhado.ts). custo_forplan/custo_holdback NÃO
  // usam mais isso (ver get() acima, coluna direta) — e custo_adm fica de
  // fora de propósito (sem CODIGO_CUSTO/TIPO mapeado) — nem é calculado
  // aqui, nem tem campo obrigatório em VeiculoParsed.
  const buscaCategoria = (categoria: CategoriaCustoDetalhado) =>
    buscarCustoDetalhado(lookups.mapasCustosDetalhados?.[categoria] ?? new Map(), chassiResumido, lojaAtual);

  const veiculo: VeiculoParsed = {
    cod_empresa: asInt(get("cod_empresa")) ?? 0,
    chassi: asStr(get("chassi")) ?? "",
    placa: asStr(get("placa")) ?? "",
    marca: asStr(get("marca")),
    modelo: asStr(get("modelo")) ?? "",
    ano_fabricacao,
    ano_modelo,
    cor_externa,
    combustivel,
    km: asInt(get("km")),
    patio,
    descricao_situacao: asStr(get("descricao_situacao")),
    preco_venda: asNum(get("preco_venda")),
    valor_aquisicao: asNum(get("valor_aquisicao")),
    custo_total: asNum(get("custo_total")),
    dias_patio,
    data_entrada,
    vendedor_recebeu: asStr(get("vendedor_recebeu")),
    cod_proposta: asStrCodigoPositivo(get("cod_proposta")),
    valoriza,
    custo_impostos: buscaCategoria("custo_impostos"),
    custo_revisoes: buscaCategoria("custo_revisoes"),
    custo_holdback: asNum(get("custo_holdback")) ?? 0,
    custo_acessorios: buscaCategoria("custo_acessorios"),
    custo_forplan: asNum(get("custo_forplan")) ?? 0,
    custo_comissoes: buscaCategoria("custo_comissoes"),
    custo_despesas_gerais: buscaCategoria("custo_despesas_gerais"),
    consignado: asStr(row["CONSIGNATO"]) === "S",
  };

  return { veiculo, camposSemFonte };
}

export function mapearVeiculos(
  rows: Record<string, unknown>[],
  lookups: LookupsVeiculo = {},
): { veiculos: VeiculoParsed[]; warnings: string[] } {
  const veiculos: VeiculoParsed[] = [];
  const camposSemFonteVistos = new Set<string>();
  const patiosNaoMapeados = new Map<string, number>();
  const coresNaoMapeadas = new Map<string, number>();

  for (const row of rows) {
    const { veiculo, camposSemFonte } = mapearVeiculo(row, lookups);
    veiculos.push(veiculo);
    for (const c of camposSemFonte) {
      const codigoPatioNaoMapeado = c.match(/^patio_nao_mapeado:(.+)$/)?.[1];
      const codigoCorNaoMapeado = c.match(/^cor_nao_mapeada:(.+)$/)?.[1];
      if (codigoPatioNaoMapeado) {
        patiosNaoMapeados.set(codigoPatioNaoMapeado, (patiosNaoMapeados.get(codigoPatioNaoMapeado) ?? 0) + 1);
      } else if (codigoCorNaoMapeado) {
        coresNaoMapeadas.set(codigoCorNaoMapeado, (coresNaoMapeadas.get(codigoCorNaoMapeado) ?? 0) + 1);
      } else {
        camposSemFonteVistos.add(c);
      }
    }
  }

  const warnings: string[] = [];
  if (camposSemFonteVistos.size > 0) {
    warnings.push(
      `Campos sem coluna correspondente encontrada em NBS.VEICULOS (candidatos não bateram): ${[...camposSemFonteVistos].join(", ")}. ` +
        `Confira o nome real da coluna e ajuste CANDIDATOS em mapear-veiculo.ts.`,
    );
  }
  for (const [codigo, qtd] of patiosNaoMapeados) {
    warnings.push(`Código de pátio ${codigo} não mapeado (${qtd} veículo(s)) — adicionar em MAPA_PATIO.`);
  }
  for (const [codigo, qtd] of coresNaoMapeadas) {
    warnings.push(`Código de cor ${codigo} não mapeado (${qtd} veículo(s)) — adicionar em MAPA_COR.`);
  }

  return { veiculos, warnings };
}
