/**
 * Parser PURO das exportações novas do Auto Avaliar — Story 2.3a (CA5–CA10).
 *
 *  - "Listagem de Anúncios" (16 colunas): situação, datas e preços de cada Anúncio.
 *  - "Resultados Gerenciais" (31 colunas): veículo, ofertas e visualizações de cada Anúncio.
 *  - "Veículos Disponíveis" (Dashboard do portal, 26 colunas): veículos cadastrados SEM anúncio
 *    ativo — o número "Veículos Disponíveis" do painel. Não se junta aos anúncios: é uma lista à
 *    parte (`juntarDisponiveis`). "Link Laudo" (URL assinada) e "Usuário Inclusão" são
 *    descartados na leitura, e a última linha ("Total de veículos: N") é rodapé.
 *
 * As duas são juntadas pelo número do anúncio (`Anúncio` = `ID da Avaliação`). Diferente do
 * `.xls` antigo (HTML disfarçado, `auto-avaliar-ofertas-xls.ts`, intocado), estas são `.xlsx` de
 * verdade, com TODAS as células em texto e número com PONTO decimal (`"135000.00"`).
 *
 * Requisito C3 da arquitetura: roda igual no navegador e no Node (o robô da 2.3b reusa este
 * parser no servidor). Por isso: sem DOM, sem `File`, sem `TextDecoder` de HTML — só bytes →
 * SheetJS (`type: "array"`).
 *
 * ⚠️ LGPD (CA9): "Participantes que visualizaram" é descartada NA LEITURA — o mapa de
 * cabeçalhos não tem chave para ela, então o índice dela nunca é lido.
 *
 * Colunas localizadas pelo NOME do cabeçalho, sem acento/caixa/espaço extra, nunca pela posição
 * (CA6). 100% PURO: sem I/O, sem `Date.now()`, sem rede, sem banco.
 */

import * as XLSX from "xlsx";
import { normalizarPlaca } from "@/lib/utils/placa";
import type {
  AnuncioLido,
  MetaFonteAA,
  SituacaoAA,
  StatusDisponivelAA,
  TipoArquivoAA,
  VeiculoDisponivelAA,
} from "@/lib/auto-avaliar/anuncios/tipos";

// ─── Erros ───────────────────────────────────────────────────────────────────

export type ErroAnunciosCodigo =
  | "ARQUIVO_ILEGIVEL"
  | "ARQUIVO_DESCONHECIDO"
  | "COLUNA_OBRIGATORIA_AUSENTE"
  | "ARQUIVO_SEM_LINHAS"
  | "ARQUIVO_GRANDE_DEMAIS";

export type ErroAnuncios = {
  codigo: ErroAnunciosCodigo;
  /** Nome do arquivo em que o erro aconteceu. */
  arquivo: string;
  /** Coluna que faltou — só em `COLUNA_OBRIGATORIA_AUSENTE`. */
  coluna?: string;
  /** Linhas de dados — só em `ARQUIVO_GRANDE_DEMAIS`. */
  linhas?: number;
};

const ROTULO_ERRO: Record<ErroAnunciosCodigo, string> = {
  ARQUIVO_ILEGIVEL: "Não consegui ler o arquivo \"{arquivo}\". Ele é a exportação .xlsx do Auto Avaliar?",
  ARQUIVO_DESCONHECIDO:
    "Não reconheci o arquivo \"{arquivo}\". Suba a Listagem de Anúncios, os Resultados Gerenciais e/ou os Veículos Disponíveis do Auto Avaliar (ou o .xls Veículos em Oferta).",
  COLUNA_OBRIGATORIA_AUSENTE: "A coluna \"{coluna}\" não está no arquivo \"{arquivo}\". O Auto Avaliar mudou a exportação?",
  ARQUIVO_SEM_LINHAS: "O arquivo \"{arquivo}\" não tem nenhuma linha.",
  ARQUIVO_GRANDE_DEMAIS: "O arquivo \"{arquivo}\" tem {n} linhas — acima do limite de {max}. Filtre um período menor no portal.",
};

export function mensagemErroAnuncios(erro: ErroAnuncios): string {
  return ROTULO_ERRO[erro.codigo]
    .replace("{arquivo}", erro.arquivo)
    .replace("{coluna}", erro.coluna ?? "")
    .replace("{n}", String(erro.linhas ?? 0))
    .replace("{max}", String(MAX_LINHAS_ANUNCIOS));
}

// ─── Constantes ──────────────────────────────────────────────────────────────

/** Teto de linhas por arquivo (CA7). Hoje: 1.592 em 30 dias; o portal corta em 5.000. */
export const MAX_LINHAS_ANUNCIOS = 20000;

/** Fuso do negócio, fixo: Brasil sem horário de verão desde 2019 → UTC−03:00. */
const OFFSET_SAO_PAULO_HORAS = 3;

// ─── Cabeçalhos ──────────────────────────────────────────────────────────────

type ColListagem =
  | "numero"
  | "anunciante"
  | "placa"
  | "dias"
  | "status"
  | "veiculo"
  | "inclusao"
  | "inicial"
  | "validade"
  | "compra"
  | "minimo"
  | "compre_por"
  | "fipe"
  | "web"
  | "aav";

type ColResultados =
  | "loja"
  | "numero"
  | "data_inicial"
  | "hora_inicial"
  | "data_final"
  | "hora_final"
  | "placa"
  | "marca"
  | "modelo"
  | "versao"
  | "ano_fab"
  | "km"
  | "cor"
  | "compra"
  | "minimo"
  | "compre_por"
  | "status"
  | "qtd_ofertas"
  | "maior_oferta"
  | "visualizacoes"
  | "lojas_visualizaram";

/** Rótulo normalizado → chave. Sem entrada para "participantes que visualizaram" (CA9). */
const MAPA_LISTAGEM: Record<string, ColListagem> = {
  "anuncio": "numero",
  "anunciante": "anunciante",
  "placa": "placa",
  "dias em estoque": "dias",
  "status": "status",
  "veiculos": "veiculo",
  "inclusao": "inclusao",
  "inicial": "inicial",
  "validade": "validade",
  "compra": "compra",
  "minimo": "minimo",
  "compre por": "compre_por",
  "fipe": "fipe",
  "web": "web",
  "aav": "aav",
};

const MAPA_RESULTADOS: Record<string, ColResultados> = {
  "loja": "loja",
  "id da avaliacao": "numero",
  "data inicial": "data_inicial",
  "hora inicial": "hora_inicial",
  "data final": "data_final",
  "hora final": "hora_final",
  "placa": "placa",
  "marca": "marca",
  "modelo": "modelo",
  "versao": "versao",
  "ano fab": "ano_fab",
  "km": "km",
  "cor": "cor",
  "r compra": "compra",
  "r minimo": "minimo",
  "compre por": "compre_por",
  "status": "status",
  "qtde ofertas": "qtd_ofertas",
  "valor maior oferta": "maior_oferta",
  "qtde total visual": "visualizacoes",
  "qtde lojas visual": "lojas_visualizaram",
};

type ColDisponiveis =
  | "id_veiculo"
  | "loja"
  | "placa"
  | "data_cadastro"
  | "marca"
  | "modelo"
  | "versao"
  | "ano"
  | "km"
  | "minimo"
  | "compre_por"
  | "status"
  | "fipe"
  | "web"
  | "aav"
  | "dias"
  | "visualizacoes"
  | "qtd_ofertas"
  | "qtd_anuncios"
  | "origem";

/** Sem entrada para "Link Laudo" (URL assinada) nem "Usuário Inclusão": nunca são lidas. */
const MAPA_DISPONIVEIS: Record<string, ColDisponiveis> = {
  "id veiculo": "id_veiculo",
  "loja": "loja",
  "placa": "placa",
  "data cadastro": "data_cadastro",
  "marca": "marca",
  "modelo": "modelo",
  "versao": "versao",
  "ano": "ano",
  "km": "km",
  "valor compra minimo": "minimo",
  "valor compre por": "compre_por",
  "status": "status",
  "valor fipe": "fipe",
  "media web": "web",
  "media aav": "aav",
  "dias estoque": "dias",
  "quantidade visualizacao": "visualizacoes",
  "quantidade de ofertas": "qtd_ofertas",
  "quantidade de anuncios": "qtd_anuncios",
  "origem": "origem",
};

/** Obrigatórias, com o nome como aparece no portal (para a mensagem da CA6). */
const OBRIGATORIAS_LISTAGEM: ReadonlyArray<[string, ColListagem]> = [
  ["Anúncio", "numero"],
  ["Anunciante", "anunciante"],
  ["Placa", "placa"],
  ["Dias em Estoque", "dias"],
  ["Status", "status"],
  ["Inclusão", "inclusao"],
  ["Validade", "validade"],
  ["Compra", "compra"],
  ["Mínimo", "minimo"],
  ["Compre Por", "compre_por"],
];

const OBRIGATORIAS_RESULTADOS: ReadonlyArray<[string, ColResultados]> = [
  ["Loja", "loja"],
  ["ID da Avaliação", "numero"],
  ["Placa", "placa"],
  ["Status", "status"],
  ["Qtde Ofertas", "qtd_ofertas"],
  ["Valor Maior Oferta", "maior_oferta"],
  ["Qtde Total Visual.", "visualizacoes"],
  ["Qtde Lojas Visual.", "lojas_visualizaram"],
];

const OBRIGATORIAS_DISPONIVEIS: ReadonlyArray<[string, ColDisponiveis]> = [
  ["ID Veículo", "id_veiculo"],
  ["Loja", "loja"],
  ["Placa", "placa"],
  ["Data Cadastro", "data_cadastro"],
  ["Status", "status"],
];

const ACENTOS = /[̀-ͯ]/g;

/** Sem acento, minúsculas, só letras/dígitos separados por um espaço. */
export function normalizarRotuloAA(s: string): string {
  return s.normalize("NFD").replace(ACENTOS, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

// ─── Células ─────────────────────────────────────────────────────────────────

function texto(v: unknown): string {
  if (v === null || v === undefined) return "";
  return String(v).trim();
}

function textoOuNull(v: unknown): string | null {
  const t = texto(v);
  return t === "" ? null : t;
}

const NUMERO_PONTO = /^-?\d+(\.\d+)?$/;

/** Número com ponto decimal (`"135000.00"`), arredondado ao centavo. Vazio ou ilegível → null. */
function numeroPonto(v: unknown): number | null {
  const t = texto(v);
  if (!NUMERO_PONTO.test(t)) return null;
  return Math.round(Number(t) * 100) / 100;
}

/** Valor monetário em que 0 é AUSÊNCIA (CA7: Mínimo, Compre por, Fipe, Web, AAV, maior oferta). */
function valorZeroAusente(v: unknown): number | null {
  const n = numeroPonto(v);
  return n === null || n === 0 ? null : n;
}

/** Inteiro em que 0 é valor real (Qtde Ofertas, visualizações, dias). */
function inteiro(v: unknown): number | null {
  const n = numeroPonto(v);
  return n === null ? null : Math.trunc(n);
}

/**
 * `dd/mm/aaaa hh:mm[:ss]` (ou data + hora em colunas separadas, hora `h:mm:ss`) no fuso de
 * São Paulo → ISO em UTC. Ilegível → null.
 */
export function dataHoraSaoPaulo(data: string, hora?: string): string | null {
  const d = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(data.trim());
  if (!d) return null;
  let hh = d[4] ? Number(d[4]) : 0;
  let mi = d[5] ? Number(d[5]) : 0;
  let ss = d[6] ? Number(d[6]) : 0;
  if (hora && hora.trim() !== "") {
    const h = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(hora.trim());
    if (!h) return null;
    hh = Number(h[1]);
    mi = Number(h[2]);
    ss = h[3] ? Number(h[3]) : 0;
  }
  const dia = Number(d[1]);
  const mes = Number(d[2]);
  const ano = Number(d[3]);
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31 || hh > 23 || mi > 59 || ss > 59) return null;
  return new Date(Date.UTC(ano, mes - 1, dia, hh + OFFSET_SAO_PAULO_HORAS, mi, ss)).toISOString();
}

const SITUACOES: Record<string, SituacaoAA> = {
  "em oferta": "em_oferta",
  "esperando aprovacao": "esperando_aprovacao",
  "pendente": "pendente",
  "inativo": "inativo",
  "suspenso": "suspenso",
  "vendido": "vendido",
};

/** Situação comparada sem caixa e sem acento (`Em Oferta` × `Em oferta`). */
export function situacaoDoTexto(t: string): SituacaoAA {
  return SITUACOES[normalizarRotuloAA(t)] ?? "desconhecida";
}

/** Anunciante sem o sufixo de cidade dos Resultados (`NAVESA - GO/GWM (Goiania/GO)`). */
export function anuncianteSemSufixo(t: string): string {
  return t.replace(/\s*\([^)]*\)\s*$/, "").trim();
}

// ─── Leitura da planilha ─────────────────────────────────────────────────────

type Planilha = { cabecalho: string[]; linhas: unknown[][] };

function ehZip(bytes: Uint8Array): boolean {
  return bytes.length > 3 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

function lerPlanilha(bytes: Uint8Array): Planilha | null {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(bytes, { type: "array", dense: true });
  } catch {
    return null;
  }
  const nome = wb.SheetNames[0];
  const sheet = nome ? wb.Sheets[nome] : undefined;
  if (!sheet) return null;
  // raw: false → o texto da célula. As células já são texto; isto evita qualquer conversão
  // automática de número/data do SheetJS.
  const matriz = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null, raw: false, blankrows: false });
  if (matriz.length === 0) return { cabecalho: [], linhas: [] };
  return { cabecalho: (matriz[0] ?? []).map((c) => normalizarRotuloAA(texto(c))), linhas: matriz.slice(1) };
}

/** Tipo de um arquivo lido: os dois de anúncios + a lista de Veículos Disponíveis. */
export type TipoArquivoLidoAA = TipoArquivoAA | "disponiveis";

/** Identifica pelo CABEÇALHO (CA6). */
function tipoDoCabecalho(cab: ReadonlyArray<string>): TipoArquivoLidoAA | null {
  const s = new Set(cab);
  if (s.has("id da avaliacao")) return "resultados";
  if (s.has("id veiculo") && s.has("data cadastro")) return "disponiveis";
  if (s.has("anuncio") && s.has("anunciante")) return "listagem";
  return null;
}

function indices<K extends string>(cab: ReadonlyArray<string>, mapa: Record<string, K>): Partial<Record<K, number>> {
  const idx: Partial<Record<K, number>> = {};
  cab.forEach((rotulo, i) => {
    const k = mapa[rotulo];
    if (k !== undefined && idx[k] === undefined) idx[k] = i;
  });
  return idx;
}

// ─── API ─────────────────────────────────────────────────────────────────────

export type ArquivoAA = { nome: string; bytes: Uint8Array | ArrayBuffer };

/** O que o dropzone precisa saber antes de escolher o caminho (CA6, CA11, E12). */
export type IdentificacaoArquivo = "listagem" | "resultados" | "disponiveis" | "xls_antigo" | "desconhecido";

/**
 * Identifica o arquivo pelo conteúdo: `.xlsx` de verdade (zip) pelo cabeçalho; o resto é
 * tratado como o `.xls` antigo (HTML disfarçado), que o parser da 2.2 valida pelo cabeçalho dele.
 */
export function identificarArquivoAA(bytes: Uint8Array | ArrayBuffer): IdentificacaoArquivo {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (!ehZip(b)) return "xls_antigo";
  const p = lerPlanilha(b);
  if (!p) return "desconhecido";
  return tipoDoCabecalho(p.cabecalho) ?? "desconhecido";
}

export type ParteListagem = Omit<
  AnuncioLido,
  "marca" | "modelo" | "versao" | "ano_fabricacao" | "km" | "cor" | "qtd_ofertas" | "maior_oferta" | "visualizacoes" | "lojas_que_visualizaram" | "na_listagem" | "nos_resultados"
>;

export type ParteResultados = Pick<
  AnuncioLido,
  | "numero"
  | "anunciante"
  | "placa_raw"
  | "placa_norm"
  | "marca"
  | "modelo"
  | "versao"
  | "ano_fabricacao"
  | "km"
  | "cor"
  | "situacao"
  | "situacao_texto"
  | "inicio"
  | "validade"
  | "compra"
  | "minimo"
  | "compre_por"
  | "qtd_ofertas"
  | "maior_oferta"
  | "visualizacoes"
  | "lojas_que_visualizaram"
>;

type Lido<T> = { ok: true; itens: T[]; avisos: string[] } | { ok: false; erro: ErroAnuncios };

function validar<K extends string>(
  arquivo: string,
  p: Planilha,
  obrigatorias: ReadonlyArray<[string, K]>,
  idx: Partial<Record<K, number>>,
): ErroAnuncios | null {
  for (const [nome, k] of obrigatorias) {
    if (idx[k] === undefined) return { codigo: "COLUNA_OBRIGATORIA_AUSENTE", arquivo, coluna: nome };
  }
  if (p.linhas.length === 0) return { codigo: "ARQUIVO_SEM_LINHAS", arquivo };
  if (p.linhas.length > MAX_LINHAS_ANUNCIOS) return { codigo: "ARQUIVO_GRANDE_DEMAIS", arquivo, linhas: p.linhas.length };
  return null;
}

function lerListagem(arquivo: string, p: Planilha): Lido<ParteListagem> {
  const idx = indices(p.cabecalho, MAPA_LISTAGEM);
  const erro = validar(arquivo, p, OBRIGATORIAS_LISTAGEM, idx);
  if (erro) return { ok: false, erro };
  const c = (row: unknown[], k: ColListagem): unknown => (idx[k] === undefined ? null : row[idx[k] as number]);
  const itens: ParteListagem[] = [];
  const avisos: string[] = [];
  for (const row of p.linhas) {
    const numero = inteiro(c(row, "numero"));
    if (numero === null) {
      avisos.push("Linha(s) da Listagem sem número de anúncio ignorada(s).");
      continue;
    }
    const placa_raw = texto(c(row, "placa"));
    const situacao_texto = texto(c(row, "status"));
    itens.push({
      numero,
      anunciante: anuncianteSemSufixo(texto(c(row, "anunciante"))),
      placa_raw,
      placa_norm: normalizarPlaca(placa_raw),
      veiculo_descricao: textoOuNull(c(row, "veiculo")),
      situacao: situacaoDoTexto(situacao_texto),
      situacao_texto,
      inclusao: dataHoraSaoPaulo(texto(c(row, "inclusao"))),
      inicio: dataHoraSaoPaulo(texto(c(row, "inicial"))),
      validade: dataHoraSaoPaulo(texto(c(row, "validade"))),
      dias_no_auto_avaliar: inteiro(c(row, "dias")),
      compra: numeroPonto(c(row, "compra")),
      minimo: valorZeroAusente(c(row, "minimo")),
      compre_por: valorZeroAusente(c(row, "compre_por")),
      fipe: valorZeroAusente(c(row, "fipe")),
      web: valorZeroAusente(c(row, "web")),
      aav: valorZeroAusente(c(row, "aav")),
    });
  }
  return { ok: true, itens, avisos };
}

function lerResultados(arquivo: string, p: Planilha): Lido<ParteResultados> {
  const idx = indices(p.cabecalho, MAPA_RESULTADOS);
  const erro = validar(arquivo, p, OBRIGATORIAS_RESULTADOS, idx);
  if (erro) return { ok: false, erro };
  const c = (row: unknown[], k: ColResultados): unknown => (idx[k] === undefined ? null : row[idx[k] as number]);
  const itens: ParteResultados[] = [];
  const avisos: string[] = [];
  for (const row of p.linhas) {
    const numero = inteiro(c(row, "numero"));
    if (numero === null) {
      avisos.push("Linha(s) dos Resultados sem ID da Avaliação ignorada(s).");
      continue;
    }
    const placa_raw = texto(c(row, "placa"));
    const situacao_texto = texto(c(row, "status"));
    itens.push({
      numero,
      anunciante: anuncianteSemSufixo(texto(c(row, "loja"))),
      placa_raw,
      placa_norm: normalizarPlaca(placa_raw),
      marca: textoOuNull(c(row, "marca")),
      modelo: textoOuNull(c(row, "modelo")),
      versao: textoOuNull(c(row, "versao")),
      ano_fabricacao: inteiro(c(row, "ano_fab")),
      km: inteiro(c(row, "km")),
      cor: textoOuNull(c(row, "cor")),
      situacao: situacaoDoTexto(situacao_texto),
      situacao_texto,
      inicio: dataHoraSaoPaulo(texto(c(row, "data_inicial")), texto(c(row, "hora_inicial"))),
      validade: dataHoraSaoPaulo(texto(c(row, "data_final")), texto(c(row, "hora_final"))),
      compra: numeroPonto(c(row, "compra")),
      minimo: valorZeroAusente(c(row, "minimo")),
      compre_por: valorZeroAusente(c(row, "compre_por")),
      qtd_ofertas: inteiro(c(row, "qtd_ofertas")),
      maior_oferta: valorZeroAusente(c(row, "maior_oferta")),
      visualizacoes: inteiro(c(row, "visualizacoes")),
      lojas_que_visualizaram: inteiro(c(row, "lojas_visualizaram")),
    });
  }
  return { ok: true, itens, avisos };
}

const STATUS_DISPONIVEL: Record<string, StatusDisponivelAA> = { ativo: "ativo", pendente: "pendente" };

const RODAPE_TOTAL = /total de ve[ií]culos:?\s*(\d+)/i;

type LidoDisponiveis = { ok: true; itens: VeiculoDisponivelAA[]; avisos: string[]; total_rodape: number | null } | { ok: false; erro: ErroAnuncios };

function lerDisponiveis(arquivo: string, p: Planilha): LidoDisponiveis {
  const idx = indices(p.cabecalho, MAPA_DISPONIVEIS);
  const erro = validar(arquivo, p, OBRIGATORIAS_DISPONIVEIS, idx);
  if (erro) return { ok: false, erro };
  const c = (row: unknown[], k: ColDisponiveis): unknown => (idx[k] === undefined ? null : row[idx[k] as number]);
  const itens: VeiculoDisponivelAA[] = [];
  const avisos: string[] = [];
  let total_rodape: number | null = null;
  for (const row of p.linhas) {
    if (row.every((v) => texto(v) === "")) continue;
    const placa_raw = texto(c(row, "placa"));
    const id_veiculo = inteiro(c(row, "id_veiculo"));
    // Rodapé do portal: "Totais" | "Total de veículos: 102", sem placa nem ID.
    if (placa_raw === "" && id_veiculo === null) {
      for (const v of row) {
        const m = RODAPE_TOTAL.exec(texto(v));
        if (m) total_rodape = Number(m[1]);
      }
      continue;
    }
    if (placa_raw === "") avisos.push("Veículo(s) Disponível(is) sem placa, fora do cruzamento com o sistema.");
    const status_texto = texto(c(row, "status"));
    itens.push({
      id_veiculo,
      loja: anuncianteSemSufixo(texto(c(row, "loja"))),
      placa_raw,
      placa_norm: normalizarPlaca(placa_raw),
      marca: textoOuNull(c(row, "marca")),
      modelo: textoOuNull(c(row, "modelo")),
      versao: textoOuNull(c(row, "versao")),
      ano: inteiro(c(row, "ano")),
      km: inteiro(c(row, "km")),
      data_cadastro: dataHoraSaoPaulo(texto(c(row, "data_cadastro"))),
      status: STATUS_DISPONIVEL[normalizarRotuloAA(status_texto)] ?? "desconhecido",
      status_texto,
      minimo: valorZeroAusente(c(row, "minimo")),
      compre_por: valorZeroAusente(c(row, "compre_por")),
      fipe: valorZeroAusente(c(row, "fipe")),
      web: valorZeroAusente(c(row, "web")),
      aav: valorZeroAusente(c(row, "aav")),
      dias_no_auto_avaliar: inteiro(c(row, "dias")),
      visualizacoes: inteiro(c(row, "visualizacoes")),
      qtd_ofertas: inteiro(c(row, "qtd_ofertas")),
      qtd_anuncios: inteiro(c(row, "qtd_anuncios")),
      origem: textoOuNull(c(row, "origem")),
    });
  }
  const desconhecidos = new Set(itens.filter((v) => v.status === "desconhecido").map((v) => v.status_texto || "(vazio)"));
  if (desconhecidos.size > 0) avisos.push(`Status desconhecido nos Veículos Disponíveis: ${[...desconhecidos].join(", ")}.`);
  if (total_rodape !== null && total_rodape !== itens.length) {
    avisos.push(`O rodapé dos Veículos Disponíveis diz ${total_rodape} veículos, mas li ${itens.length} linhas.`);
  }
  return { ok: true, itens, avisos: [...new Set(avisos)], total_rodape };
}

/** Carimbo em ms do nome (`Listagem de Anúncios 1797445835626.xlsx`) → ISO, se plausível. */
export function carimboDoNome(nome: string): string | null {
  const m = /(\d{13})(?!\d)/.exec(nome);
  if (!m) return null;
  const ms = Number(m[1]);
  // 2020-01-01 .. 2100-01-01: fora disso não é carimbo de tempo.
  if (ms < 1577836800000 || ms > 4102444800000) return null;
  return new Date(ms).toISOString();
}

export type AnunciosParseOk = { ok: true; anuncios: AnuncioLido[]; meta: MetaFonteAA };
export type AnunciosParseErro = { ok: false; erro: ErroAnuncios };
export type AnunciosParseResult = AnunciosParseOk | AnunciosParseErro;

/**
 * O que sobra de um arquivo depois de lido: só as linhas já convertidas, sem os bytes.
 * É o que a tela guarda entre um envio e outro ("adicionar o que falta").
 */
export type ParteArquivoAA =
  | { tipo: "listagem"; nome: string; itens: ParteListagem[]; avisos: string[] }
  | { tipo: "resultados"; nome: string; itens: ParteResultados[]; avisos: string[] }
  | { tipo: "disponiveis"; nome: string; itens: VeiculoDisponivelAA[]; avisos: string[]; total_rodape: number | null };

export type LeituraArquivoAA = { ok: true; parte: ParteArquivoAA } | { ok: false; erro: ErroAnuncios };

/** Lê UM arquivo (Listagem, Resultados ou Veículos Disponíveis). Nunca lança. */
export function lerArquivoAnuncios(arq: ArquivoAA): LeituraArquivoAA {
  const bytes = arq.bytes instanceof Uint8Array ? arq.bytes : new Uint8Array(arq.bytes);
  if (!ehZip(bytes)) return { ok: false, erro: { codigo: "ARQUIVO_ILEGIVEL", arquivo: arq.nome } };
  const p = lerPlanilha(bytes);
  if (!p) return { ok: false, erro: { codigo: "ARQUIVO_ILEGIVEL", arquivo: arq.nome } };
  const tipo = tipoDoCabecalho(p.cabecalho);
  if (tipo === null) return { ok: false, erro: { codigo: "ARQUIVO_DESCONHECIDO", arquivo: arq.nome } };
  if (tipo === "disponiveis") {
    const r = lerDisponiveis(arq.nome, p);
    if (!r.ok) return { ok: false, erro: r.erro };
    return { ok: true, parte: { tipo, nome: arq.nome, itens: r.itens, avisos: r.avisos, total_rodape: r.total_rodape } };
  }
  if (tipo === "listagem") {
    const r = lerListagem(arq.nome, p);
    if (!r.ok) return { ok: false, erro: r.erro };
    return { ok: true, parte: { tipo, nome: arq.nome, itens: r.itens, avisos: r.avisos } };
  }
  const r = lerResultados(arq.nome, p);
  if (!r.ok) return { ok: false, erro: r.erro };
  return { ok: true, parte: { tipo, nome: arq.nome, itens: r.itens, avisos: r.avisos } };
}

/**
 * Lê 1 ou 2 arquivos (Listagem e/ou Resultados, em qualquer ordem) e devolve um `AnuncioLido`
 * por número de anúncio. Veículos Disponíveis, se vierem, ficam de fora (ver `juntarDisponiveis`). Nunca lança: falha vira `{ ok: false, erro }`.
 *
 * Com só um dos dois, devolve o que der e marca `meta.falta` (CA10). Dois arquivos do mesmo
 * tipo → o segundo é ignorado e `meta.falta` diz qual faltou (E10).
 */
export function parseAnunciosAutoAvaliar(arquivos: ReadonlyArray<ArquivoAA>): AnunciosParseResult {
  const partes: ParteArquivoAA[] = [];
  for (const arq of arquivos) {
    const r = lerArquivoAnuncios(arq);
    if (!r.ok) return { ok: false, erro: r.erro };
    partes.push(r.parte);
  }
  return juntarAnuncios(partes);
}

/**
 * Junta as partes já lidas por número de anúncio. Repetir um tipo → vale a primeira parte
 * daquele tipo (aviso). A ordem das partes não muda os anúncios. Partes de Veículos Disponíveis
 * são ignoradas aqui (não são anúncios).
 */
export function juntarAnuncios(partes: ReadonlyArray<ParteArquivoAA>): AnunciosParseOk {
  let listagem: { nome: string; itens: ParteListagem[] } | null = null;
  let resultados: { nome: string; itens: ParteResultados[] } | null = null;
  const avisos: string[] = [];

  for (const parte of partes) {
    if (parte.tipo === "disponiveis") continue;
    if (parte.tipo === "listagem") {
      if (listagem) {
        avisos.push(`Duas Listagens de Anúncios enviadas; usei "${listagem.nome}".`);
        continue;
      }
      listagem = { nome: parte.nome, itens: parte.itens };
    } else {
      if (resultados) {
        avisos.push(`Dois Resultados Gerenciais enviados; usei "${resultados.nome}".`);
        continue;
      }
      resultados = { nome: parte.nome, itens: parte.itens };
    }
    avisos.push(...parte.avisos);
  }

  const porNumero = new Map<number, AnuncioLido>();
  for (const l of listagem?.itens ?? []) {
    porNumero.set(l.numero, {
      ...l,
      marca: null,
      modelo: null,
      versao: null,
      ano_fabricacao: null,
      km: null,
      cor: null,
      qtd_ofertas: null,
      maior_oferta: null,
      visualizacoes: null,
      lojas_que_visualizaram: null,
      na_listagem: true,
      nos_resultados: false,
    });
  }
  let semParListagem = 0;
  let semParResultados = 0;
  let placaDivergente = 0;
  for (const r of resultados?.itens ?? []) {
    const a = porNumero.get(r.numero);
    if (a) {
      if (a.placa_norm !== r.placa_norm) placaDivergente++;
      // Situação, preços e datas: vale a Listagem (iguais em 1.592/1.592 no arquivo real).
      porNumero.set(r.numero, {
        ...a,
        marca: r.marca,
        modelo: r.modelo,
        versao: r.versao,
        ano_fabricacao: r.ano_fabricacao,
        km: r.km,
        cor: r.cor,
        qtd_ofertas: r.qtd_ofertas,
        maior_oferta: r.maior_oferta,
        visualizacoes: r.visualizacoes,
        lojas_que_visualizaram: r.lojas_que_visualizaram,
        nos_resultados: true,
      });
    } else {
      if (listagem) semParListagem++;
      porNumero.set(r.numero, {
        ...r,
        veiculo_descricao: null,
        inclusao: r.inicio,
        dias_no_auto_avaliar: null,
        fipe: null,
        web: null,
        aav: null,
        na_listagem: false,
        nos_resultados: true,
      });
    }
  }
  if (resultados) {
    for (const a of porNumero.values()) if (a.na_listagem && !a.nos_resultados) semParResultados++;
  }
  if (semParListagem > 0) avisos.push(`${semParListagem} anúncio(s) só nos Resultados Gerenciais, sem par na Listagem.`);
  if (semParResultados > 0) avisos.push(`${semParResultados} anúncio(s) só na Listagem, sem par nos Resultados Gerenciais.`);
  if (placaDivergente > 0) avisos.push(`${placaDivergente} anúncio(s) com placa diferente entre os dois arquivos; usei a da Listagem.`);

  const anuncios = [...porNumero.values()].sort((a, b) => a.numero - b.numero);
  const desconhecidas = new Set(anuncios.filter((a) => a.situacao === "desconhecida").map((a) => a.situacao_texto || "(vazia)"));
  if (desconhecidas.size > 0) avisos.push(`Situação desconhecida no Auto Avaliar: ${[...desconhecidas].join(", ")}.`);
  const semPlaca = anuncios.filter((a) => a.placa_norm === "").map((a) => a.numero);
  if (semPlaca.length > 0) avisos.push(`Anúncio(s) sem placa, fora da conferência: nº ${semPlaca.join(", ")}.`);

  const inclusoes = anuncios.map((a) => a.inclusao).filter((x): x is string => x !== null).sort();
  const nomes: Partial<Record<TipoArquivoAA, string>> = {};
  if (listagem) nomes.listagem = listagem.nome;
  if (resultados) nomes.resultados = resultados.nome;
  const carimbos = Object.values(nomes)
    .map((n) => (n ? carimboDoNome(n) : null))
    .filter((x): x is string => x !== null)
    .sort();

  const meta: MetaFonteAA = {
    arquivos: nomes,
    falta: !listagem ? "listagem" : !resultados ? "resultados" : null,
    total_anuncios: anuncios.length,
    situacoes_presentes: [...new Set(anuncios.map((a) => a.situacao))],
    periodo: { de: inclusoes[0] ?? null, ate: inclusoes[inclusoes.length - 1] ?? null },
    gerado_em: carimbos[carimbos.length - 1] ?? inclusoes[inclusoes.length - 1] ?? null,
    avisos: [...new Set(avisos)],
  };
  return { ok: true, anuncios, meta };
}

// ─── Veículos Disponíveis ────────────────────────────────────────────────────

export type DisponiveisLidos = {
  nome: string;
  /** Uma por linha do arquivo (sem o rodapé): é o número "Veículos Disponíveis" do portal. */
  veiculos: VeiculoDisponivelAA[];
  /** "Total de veículos: N" do rodapé, quando veio. */
  total_rodape: number | null;
  avisos: string[];
};

/** A parte de Veículos Disponíveis entre as partes lidas (a primeira; repetida gera aviso). `null` se não veio. */
export function juntarDisponiveis(partes: ReadonlyArray<ParteArquivoAA>): DisponiveisLidos | null {
  const lista = partes.filter((p): p is Extract<ParteArquivoAA, { tipo: "disponiveis" }> => p.tipo === "disponiveis");
  if (lista.length === 0) return null;
  const [p] = lista;
  const avisos = [...p.avisos];
  if (lista.length > 1) avisos.push(`Dois arquivos de Veículos Disponíveis enviados; usei "${p.nome}".`);
  const vistas = new Set<string>();
  const repetidas = new Set<string>();
  for (const v of p.itens) {
    if (v.placa_norm === "") continue;
    if (vistas.has(v.placa_norm)) repetidas.add(v.placa_raw || v.placa_norm);
    vistas.add(v.placa_norm);
  }
  if (repetidas.size > 0) avisos.push(`Placa repetida nos Veículos Disponíveis: ${[...repetidas].join(", ")}.`);
  return { nome: p.nome, veiculos: p.itens, total_rodape: p.total_rodape, avisos };
}
