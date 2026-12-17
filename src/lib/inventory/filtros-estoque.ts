/**
 * FILTROS DA TELA DE ESTOQUE (módulo PURO: sem React, sem Supabase, sem browser).
 *
 * É a regra de `useVeiculosTable` (filtros essenciais + "Mais filtros") extraída para que a tela
 * e o cérebro (ferramenta `relatorio_estoque`, Node) filtrem o estoque com a MESMA lógica. A tela
 * converte seus estados ("all", strings dos inputs) para `FiltrosEstoque`; o cérebro resolve os
 * termos do usuário (ex. "Ford" → "Ford Autos") e passa os valores exatos.
 *
 * Convenções (iguais à tela):
 *   - campo ausente/null = sem filtro;
 *   - listas de texto (marca, cor, combustível, situação, pátio) = igualdade exata com algum
 *     valor da lista (a tela passa um valor só; pátio compara `v.patio.trim()`);
 *   - faixas: limite inclusivo; veículo sem o campo sai quando há limite;
 *   - idade e margem: sem dado para calcular, sai se houver qualquer limite;
 *   - data de entrada: dias "YYYY-MM-DD" inclusivos, comparados pelo DIA em America/Sao_Paulo
 *     (sem hora); carro sem `data_entrada` sai quando há limite.
 */
import type { VeiculoParsed } from "@/lib/parsers/tipos-nbs";
import type { Canal, Classe } from "@/lib/pricing/classificacao";
import type { StatusCautelar } from "@/lib/inventory/cautelar-tipos";
import { calcularDesvioFipe } from "@/lib/fipe/confianca";
import { ehPraRepasse } from "@/lib/analytics/carros-pra-repassar";
import { estaReservado } from "@/lib/inventory/reservado";
import { placaCasa } from "@/lib/utils/placa";

export type FiltroFipeEstoque = "acima" | "abaixo" | "sem";
export type FiltroCautelarEstoque = StatusCautelar | "sem";
export type FiltroFlagEstoque = "promocao" | "brinde" | "qualquer";
export type FiltroSimNao = "sim" | "nao";

export type FiltrosEstoque = {
  loja?: number | null;
  /** Várias lojas (relatórios salvos): `cod_empresa` em alguma da lista. Combina com `loja` (E). */
  lojas?: readonly number[] | null;
  marcas?: readonly string[] | null;
  cores?: readonly string[] | null;
  combustiveis?: readonly string[] | null;
  situacoes?: readonly string[] | null;
  /** Comparado com `v.patio.trim()`. */
  patios?: readonly string[] | null;
  classe?: Classe | Canal | null;
  fipe?: FiltroFipeEstoque | null;
  cautelar?: FiltroCautelarEstoque | null;
  flag?: FiltroFlagEstoque | null;
  repasse?: FiltroSimNao | null;
  reservado?: FiltroSimNao | null;
  /** "sim" = só consignados; "nao" = sem consignados (065). */
  consignado?: FiltroSimNao | null;
  anoMin?: number | null;
  anoMax?: number | null;
  kmMin?: number | null;
  kmMax?: number | null;
  precoMin?: number | null;
  precoMax?: number | null;
  diasMin?: number | null;
  diasMax?: number | null;
  idadeMin?: number | null;
  idadeMax?: number | null;
  margemMin?: number | null;
  margemMax?: number | null;
  /** Data de entrada mínima, dia ISO "YYYY-MM-DD" (inclusivo, fuso America/Sao_Paulo). */
  dataEntradaDe?: string | null;
  /** Data de entrada máxima, dia ISO "YYYY-MM-DD" (inclusivo, fuso America/Sao_Paulo). */
  dataEntradaAte?: string | null;
  /** Busca da tela: placa, chassi, modelo e marca (contém, sem caixa) ou placa sem hífen. */
  busca?: string | null;
};

/** Flags de promoção/brinde por chassi (subconjunto de `FlagsVeiculo`). */
export type FlagsFiltro = { em_promocao?: boolean | null; brinde_acessorios?: boolean | null };

/** Dados de apoio que alguns filtros consultam (a tela tira dos hooks; o cérebro, do snapshot). */
export type ApoioFiltrosEstoque = {
  /** Ano de referência para idade e repasse (a tela usa o ano corrente). */
  anoRef: number;
  /** Classe/canal por veículo; obrigatório só com filtro `classe` (sem classificação = sai). */
  classificacao?: (v: VeiculoParsed) => { classe: Classe; canal: Canal } | undefined;
  cautelares?: Readonly<Record<string, StatusCautelar>>;
  flags?: Readonly<Record<string, FlagsFiltro | undefined>>;
  /** Preço FIPE confiável por chassi (`precoFipeConfiavel`), ou null. */
  precoFipe?: (chassi: string) => number | null;
};

const DIA_BRT = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const RE_DIA_ISO = /^\d{4}-\d{2}-\d{2}$/;
/** Timestamp ISO SEM fuso ("YYYY-MM-DDTHH:mm[:ss[.sss]]", "T" ou espaço). */
const RE_TIMESTAMP_SEM_FUSO = /^(\d{4}-\d{2}-\d{2})[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;

/**
 * Dia civil "YYYY-MM-DD" no fuso America/Sao_Paulo (null se ausente/inválido), independente do
 * TZ do processo:
 *   - `Date` ou string com fuso (Z/±hh:mm): o instante convertido para Brasília;
 *   - date puro "YYYY-MM-DD": é o próprio dia (não vira meia-noite UTC = dia anterior em BRT);
 *   - timestamp sem fuso: lido como horário de Brasília, então o dia é a parte da data.
 */
export function diaBrt(d: Date | string | null | undefined): string | null {
  if (d == null) return null;
  if (typeof d === "string") {
    const s = d.trim();
    if (RE_DIA_ISO.test(s)) return diaIsoOuNull(s);
    const semFuso = RE_TIMESTAMP_SEM_FUSO.exec(s);
    if (semFuso) return diaIsoOuNull(semFuso[1]);
  }
  const t = new Date(d);
  return Number.isNaN(t.getTime()) ? null : DIA_BRT.format(t);
}

/** Dia ISO "YYYY-MM-DD" válido, ou null (vazio/inválido/não-string = sem filtro). */
export function diaIsoOuNull(s: unknown): string | null {
  if (typeof s !== "string") return null;
  const t = s.trim();
  if (!RE_DIA_ISO.test(t)) return null;
  const d = new Date(`${t}T12:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t ? null : t;
}

const diaBR = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/**
 * Valor da linha de meta para o período de entrada: "01/12/2026 a 07/12/2026",
 * "a partir de 01/12/2026", "até 07/12/2026"; null sem limite.
 */
export function rotuloPeriodoEntrada(de: unknown, ate: unknown): string | null {
  const d = diaIsoOuNull(de), a = diaIsoOuNull(ate);
  if (d && a) return `${diaBR(d)} a ${diaBR(a)}`;
  if (d) return `a partir de ${diaBR(d)}`;
  if (a) return `até ${diaBR(a)}`;
  return null;
}

/** `true` quando os dois limites são datas válidas e "De" é depois de "Até" (período vazio). */
export function periodoEntradaInvertido(de: unknown, ate: unknown): boolean {
  const d = diaIsoOuNull(de), a = diaIsoOuNull(ate);
  return d != null && a != null && d > a;
}

const ativo = (n: number | null | undefined): n is number => n != null;

function naLista(valor: string | null | undefined, lista: readonly string[] | null | undefined): boolean {
  return lista == null || (valor != null && lista.includes(valor));
}

/** `true` se o veículo passa em TODOS os filtros (E lógico), com a regra da tela de Estoque. */
export function passaFiltrosEstoque(v: VeiculoParsed, f: FiltrosEstoque, apoio: ApoioFiltrosEstoque): boolean {
  if (f.loja != null && v.cod_empresa !== f.loja) return false;
  if (f.lojas != null && !f.lojas.includes(v.cod_empresa)) return false;
  if (f.marcas != null && !naLista(v.marca, f.marcas)) return false;
  if (f.cores != null && !naLista(v.cor_externa, f.cores)) return false;
  if (f.combustiveis != null && !naLista(v.combustivel, f.combustiveis)) return false;
  if (f.situacoes != null && !naLista(v.descricao_situacao, f.situacoes)) return false;
  if (f.patios != null && !f.patios.includes(v.patio.trim())) return false;
  if (f.classe != null) {
    const c = apoio.classificacao?.(v);
    if (!c) return false;
    if (f.classe === "showroom" || f.classe === "repasse") {
      if (c.canal !== f.classe) return false;
    } else if (c.classe !== f.classe) {
      return false;
    }
  }
  if (f.cautelar != null) {
    const c = apoio.cautelares?.[v.chassi] ?? null;
    if (f.cautelar === "sem") {
      if (c !== null) return false;
    } else if (c !== f.cautelar) {
      return false;
    }
  }
  if (f.flag != null) {
    const fl = apoio.flags?.[v.chassi];
    if (f.flag === "promocao" && !fl?.em_promocao) return false;
    if (f.flag === "brinde" && !fl?.brinde_acessorios) return false;
    if (f.flag === "qualquer" && !(fl?.em_promocao || fl?.brinde_acessorios)) return false;
  }
  if (f.fipe != null) {
    // Match não confirmado conta como "sem FIPE": o filtro reflete o que a tabela exibe.
    const precoConfiavel = apoio.precoFipe?.(v.chassi) ?? null;
    const desv = calcularDesvioFipe(v.preco_venda, precoConfiavel);
    if (f.fipe === "sem") {
      if (precoConfiavel != null) return false;
    } else if (!desv) {
      return false;
    } else if (f.fipe === "acima" && desv.pct <= 0) {
      return false;
    } else if (f.fipe === "abaixo" && desv.pct >= 0) {
      return false;
    }
  }
  if (ativo(f.anoMin) && (v.ano_modelo ?? -Infinity) < f.anoMin) return false;
  if (ativo(f.anoMax) && (v.ano_modelo ?? Infinity) > f.anoMax) return false;
  if (ativo(f.kmMin) && (v.km ?? -Infinity) < f.kmMin) return false;
  if (ativo(f.kmMax) && (v.km ?? Infinity) > f.kmMax) return false;
  if (ativo(f.precoMin) && (v.preco_venda ?? -Infinity) < f.precoMin) return false;
  if (ativo(f.precoMax) && (v.preco_venda ?? Infinity) > f.precoMax) return false;
  if (ativo(f.diasMin) && (v.dias_patio ?? -Infinity) < f.diasMin) return false;
  if (ativo(f.diasMax) && (v.dias_patio ?? Infinity) > f.diasMax) return false;
  if (f.dataEntradaDe || f.dataEntradaAte) {
    const dia = diaBrt(v.data_entrada);
    if (dia == null) return false;
    if (f.dataEntradaDe && dia < f.dataEntradaDe) return false;
    if (f.dataEntradaAte && dia > f.dataEntradaAte) return false;
  }
  if (f.consignado === "sim" && !v.consignado) return false;
  if (f.consignado === "nao" && v.consignado) return false;
  if (f.repasse != null) {
    const ehRepasse = ehPraRepasse(v, apoio.anoRef);
    if (f.repasse === "sim" && !ehRepasse) return false;
    if (f.repasse === "nao" && ehRepasse) return false;
  }
  if (f.reservado != null) {
    const reservado = estaReservado(v);
    if (f.reservado === "sim" && !reservado) return false;
    if (f.reservado === "nao" && reservado) return false;
  }
  if (ativo(f.idadeMin) || ativo(f.idadeMax)) {
    const anoVeic = v.ano_fabricacao ?? v.ano_modelo;
    // Sem ano → exclui se há qualquer filtro de idade
    if (anoVeic == null || anoVeic <= 0) return false;
    const idade = apoio.anoRef - anoVeic;
    if (ativo(f.idadeMin) && idade < f.idadeMin) return false;
    if (ativo(f.idadeMax) && idade > f.idadeMax) return false;
  }
  if (ativo(f.margemMin) || ativo(f.margemMax)) {
    // Sem dados pra calcular margem → exclui se há filtro
    if (v.preco_venda == null || v.custo_total == null || v.preco_venda <= 0) return false;
    const margemPct = ((v.preco_venda - v.custo_total) / v.preco_venda) * 100;
    if (ativo(f.margemMin) && margemPct < f.margemMin) return false;
    if (ativo(f.margemMax) && margemPct > f.margemMax) return false;
  }
  if (f.busca) {
    const q = f.busca.toLowerCase();
    const hay = `${v.placa} ${v.chassi} ${v.modelo} ${v.marca ?? ""}`.toLowerCase();
    // placaCasa ignora hífen/espaço: "QAE2606" acha "QAE-2606" (placa formato antigo).
    if (!hay.includes(q) && !placaCasa(v.placa, f.busca)) return false;
  }
  return true;
}

/** Estados dos filtros como a tela guarda ("all" = sem filtro; faixas como texto dos inputs). */
export type EstadoFiltrosTela = {
  filtroLoja: string;
  filtroMarca: string;
  filtroCor: string;
  filtroComb: string;
  filtroSituacao: string;
  filtroPatio: string;
  filtroClasse: "all" | Classe | Canal;
  filtroFipe: "all" | FiltroFipeEstoque;
  filtroCautelar: "all" | FiltroCautelarEstoque;
  filtroFlag: "all" | FiltroFlagEstoque;
  filtroRepasse: "all" | FiltroSimNao;
  filtroReservado: "all" | FiltroSimNao;
  /** Opcional: só a tela de Estoque tem (065). Ausente = "all". */
  filtroConsignado?: "all" | FiltroSimNao;
  anoMin: string; anoMax: string;
  kmMin: string; kmMax: string;
  precoMin: string; precoMax: string;
  diasMin: string; diasMax: string;
  idadeMin: string; idadeMax: string;
  margemMin: string; margemMax: string;
  /** Inputs de data ("YYYY-MM-DD" ou ""). */
  dataEntradaDe: string; dataEntradaAte: string;
  search: string;
};

/** Texto do input → número (vazio ou inválido = sem filtro), como a tela sempre fez. */
function num(s: string): number | null {
  const n = Number(s);
  return s.trim() === "" || !Number.isFinite(n) ? null : n;
}

const lista = (s: string): string[] | null => (s === "all" ? null : [s]);
const semAll = <T extends string>(s: "all" | T): T | null => (s === "all" ? null : s);

/** Converte os estados da tela de Estoque em `FiltrosEstoque` (usado por `useVeiculosTable`). */
export function filtrosDaTela(e: EstadoFiltrosTela): FiltrosEstoque {
  return {
    // A tela compara String(cod_empresa) com o valor do select.
    loja: e.filtroLoja === "all" ? null : Number(e.filtroLoja),
    marcas: lista(e.filtroMarca),
    cores: lista(e.filtroCor),
    combustiveis: lista(e.filtroComb),
    situacoes: lista(e.filtroSituacao),
    patios: lista(e.filtroPatio),
    classe: semAll(e.filtroClasse),
    fipe: semAll(e.filtroFipe),
    cautelar: semAll(e.filtroCautelar),
    flag: semAll(e.filtroFlag),
    repasse: semAll(e.filtroRepasse),
    reservado: semAll(e.filtroReservado),
    consignado: semAll(e.filtroConsignado ?? "all"),
    anoMin: num(e.anoMin), anoMax: num(e.anoMax),
    kmMin: num(e.kmMin), kmMax: num(e.kmMax),
    precoMin: num(e.precoMin), precoMax: num(e.precoMax),
    diasMin: num(e.diasMin), diasMax: num(e.diasMax),
    idadeMin: num(e.idadeMin), idadeMax: num(e.idadeMax),
    margemMin: num(e.margemMin), margemMax: num(e.margemMax),
    dataEntradaDe: diaIsoOuNull(e.dataEntradaDe), dataEntradaAte: diaIsoOuNull(e.dataEntradaAte),
    busca: e.search || null,
  };
}
