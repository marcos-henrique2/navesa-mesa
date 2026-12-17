/**
 * FILTRO SALVO de um relatório (PURO). Versão 1 = os 6 filtros aprovados pelo Marcos (Q1):
 * loja, pátio, marca, situação, dias parado e data de entrada. Listas aceitam vários valores
 * (ex.: Pátio Aeroporto = AEROPORTO + OFICINA NAVESA AEROPORTO).
 *
 * Regra de segurança (doc relatorios-salvos R3): filtro desconhecido ou versão desconhecida é
 * ERRO visível ao abrir o relatório — nunca é ignorado em silêncio (senão o relatório
 * mostraria carros a mais sem ninguém perceber).
 */
import { diaIsoOuNull, rotuloPeriodoEntrada, type EstadoFiltrosTela, type FiltrosEstoque } from "@/lib/inventory/filtros-estoque";

export const VERSAO_FILTRO_SALVO = 1;

export type FiltroSalvo = {
  versao: 1;
  lojas?: number[];
  patios?: string[];
  marcas?: string[];
  situacoes?: string[];
  diasMin?: number;
  diasMax?: number;
  /** "YYYY-MM-DD" inclusivo (fuso de Brasília), como na tela de Estoque. */
  dataEntradaDe?: string;
  dataEntradaAte?: string;
};

const CHAVES: ReadonlySet<string> = new Set([
  "versao", "lojas", "patios", "marcas", "situacoes", "diasMin", "diasMax", "dataEntradaDe", "dataEntradaAte",
]);

export type LeituraFiltro = { ok: true; filtro: FiltroSalvo } | { ok: false; erro: string };

function listaTexto(v: unknown): string[] | null {
  if (!Array.isArray(v) || !v.every((x) => typeof x === "string" && x.trim() !== "")) return null;
  return v.map((x: string) => x.trim());
}

function inteiroNaoNeg(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null;
}

/** Lê e valida o filtro guardado na definição. Qualquer coisa fora da v1 = erro. */
export function lerFiltroSalvo(raw: unknown): LeituraFiltro {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, erro: "O filtro salvo deste relatório está corrompido (não é um objeto)." };
  }
  const o = raw as Record<string, unknown>;
  if (o.versao !== VERSAO_FILTRO_SALVO) {
    return {
      ok: false,
      erro: `O filtro deste relatório é da versão ${String(o.versao)} e esta versão do sistema só sabe aplicar a versão ${VERSAO_FILTRO_SALVO}. Atualize a página; se continuar, avise o suporte.`,
    };
  }
  const desconhecidos = Object.keys(o).filter((k) => !CHAVES.has(k));
  if (desconhecidos.length > 0) {
    return {
      ok: false,
      erro: `O filtro deste relatório usa ${desconhecidos.length === 1 ? "um filtro" : "filtros"} que esta versão não sabe aplicar (${desconhecidos.join(", ")}). Para não mostrar carros errados, a lista não foi montada. Corrija em ⋯ › Alterar filtro.`,
    };
  }
  const f: FiltroSalvo = { versao: 1 };
  if (o.lojas !== undefined) {
    if (!Array.isArray(o.lojas) || !o.lojas.every((x) => Number.isInteger(x))) {
      return { ok: false, erro: "Filtro de loja inválido no relatório salvo." };
    }
    f.lojas = o.lojas as number[];
  }
  for (const k of ["patios", "marcas", "situacoes"] as const) {
    if (o[k] === undefined) continue;
    const l = listaTexto(o[k]);
    if (l == null) return { ok: false, erro: `Filtro "${k}" inválido no relatório salvo.` };
    f[k] = l;
  }
  for (const k of ["diasMin", "diasMax"] as const) {
    if (o[k] === undefined) continue;
    const n = inteiroNaoNeg(o[k]);
    if (n == null) return { ok: false, erro: "Filtro de dias parado inválido no relatório salvo." };
    f[k] = n;
  }
  for (const k of ["dataEntradaDe", "dataEntradaAte"] as const) {
    if (o[k] === undefined) continue;
    const d = diaIsoOuNull(o[k]);
    if (d == null) return { ok: false, erro: "Filtro de data de entrada inválido no relatório salvo." };
    f[k] = d;
  }
  return { ok: true, filtro: f };
}

/** Converte para o formato de `filtrarEstoque` (campos ausentes = sem filtro). */
export function filtroSalvoParaFiltrosEstoque(f: FiltroSalvo): FiltrosEstoque {
  return {
    lojas: f.lojas ?? null,
    patios: f.patios ?? null,
    marcas: f.marcas ?? null,
    situacoes: f.situacoes ?? null,
    diasMin: f.diasMin ?? null,
    diasMax: f.diasMax ?? null,
    dataEntradaDe: f.dataEntradaDe ?? null,
    dataEntradaAte: f.dataEntradaAte ?? null,
  };
}

/** Rótulos dos filtros da tela que NÃO vão para o relatório salvo (o modal avisa). */
export type ContextoTelaExtra = { statusFiltro?: string; modoPrioridade?: boolean };

/**
 * Filtro salvável a partir dos estados da tela de Estoque + a lista do que ficou de fora.
 * Faixa de dias com texto inválido/negativo/decimal é tratada como "não salva" (avisada).
 */
export function filtroSalvoDaTela(
  e: EstadoFiltrosTela,
  extra: ContextoTelaExtra = {},
): { filtro: FiltroSalvo; naoSalvos: string[] } {
  const filtro: FiltroSalvo = { versao: 1 };
  const naoSalvos: string[] = [];
  if (e.filtroLoja !== "all" && Number.isInteger(Number(e.filtroLoja))) filtro.lojas = [Number(e.filtroLoja)];
  if (e.filtroPatio !== "all") filtro.patios = [e.filtroPatio];
  if (e.filtroMarca !== "all") filtro.marcas = [e.filtroMarca];
  if (e.filtroSituacao !== "all") filtro.situacoes = [e.filtroSituacao];
  for (const [k, rot] of [["diasMin", "Dias parado (mín.)"], ["diasMax", "Dias parado (máx.)"]] as const) {
    const s = e[k].trim();
    if (s === "") continue;
    const n = Number(s);
    if (Number.isInteger(n) && n >= 0) filtro[k] = n;
    else naoSalvos.push(rot);
  }
  const de = diaIsoOuNull(e.dataEntradaDe), ate = diaIsoOuNull(e.dataEntradaAte);
  if (de) filtro.dataEntradaDe = de;
  if (ate) filtro.dataEntradaAte = ate;

  const fora: [boolean, string][] = [
    [e.filtroCor !== "all", "Cor"],
    [e.filtroComb !== "all", "Combustível"],
    [e.filtroClasse !== "all", "Classe"],
    [e.filtroFipe !== "all", "FIPE"],
    [e.filtroCautelar !== "all", "Cautelar"],
    [e.filtroFlag !== "all", "Promoção/brinde"],
    [e.filtroRepasse !== "all", "Em repasse"],
    [e.filtroReservado !== "all", "Reservado"],
    [(e.filtroConsignado ?? "all") !== "all", "Consignado"],
    [!!e.anoMin.trim() || !!e.anoMax.trim(), "Ano"],
    [!!e.kmMin.trim() || !!e.kmMax.trim(), "KM"],
    [!!e.precoMin.trim() || !!e.precoMax.trim(), "Preço"],
    [!!e.idadeMin.trim() || !!e.idadeMax.trim(), "Idade"],
    [!!e.margemMin.trim() || !!e.margemMax.trim(), "Margem"],
    [!!e.search.trim(), "Busca"],
    [!!extra.statusFiltro && extra.statusFiltro !== "all", "Status (estoque real/preparação)"],
    [!!extra.modoPrioridade, "Modo prioridade"],
  ];
  for (const [ativo, rot] of fora) if (ativo) naoSalvos.push(rot);
  return { filtro, naoSalvos };
}

export function filtroSalvoVazio(f: FiltroSalvo): boolean {
  return Object.keys(f).every((k) => k === "versao");
}

/** "Pátio = AEROPORTO, OFICINA NAVESA AEROPORTO · Dias parado ≥ 30". Vazio = "Estoque inteiro". */
export function descreverFiltroSalvo(f: FiltroSalvo, nomeLoja: (cod: number) => string = (c) => `Loja ${c}`): string {
  const partes: string[] = [];
  if (f.lojas) partes.push(`Loja = ${f.lojas.length ? f.lojas.map(nomeLoja).join(", ") : "(nenhuma)"}`);
  if (f.patios) partes.push(`Pátio = ${f.patios.join(", ")}`);
  if (f.marcas) partes.push(`Marca = ${f.marcas.join(", ")}`);
  if (f.situacoes) partes.push(`Situação = ${f.situacoes.join(", ")}`);
  if (f.diasMin != null && f.diasMax != null) partes.push(`Dias parado ${f.diasMin} a ${f.diasMax}`);
  else if (f.diasMin != null) partes.push(`Dias parado ≥ ${f.diasMin}`);
  else if (f.diasMax != null) partes.push(`Dias parado ≤ ${f.diasMax}`);
  const periodo = rotuloPeriodoEntrada(f.dataEntradaDe, f.dataEntradaAte);
  if (periodo) partes.push(`Entrada ${periodo}`);
  return partes.length ? partes.join(" · ") : "Estoque inteiro";
}

/** Filtros da linha de meta do XLSX/PDF ("Pátio: AEROPORTO, OFICINA…"). */
export function filtroSalvoComoExtras(
  f: FiltroSalvo,
  nomeLoja: (cod: number) => string = (c) => `Loja ${c}`,
): { rotulo: string; valor: string }[] {
  const out: { rotulo: string; valor: string }[] = [];
  if (f.lojas) out.push({ rotulo: "Loja", valor: f.lojas.map(nomeLoja).join(", ") });
  if (f.patios) out.push({ rotulo: "Pátio", valor: f.patios.join(", ") });
  if (f.marcas) out.push({ rotulo: "Marca", valor: f.marcas.join(", ") });
  if (f.situacoes) out.push({ rotulo: "Situação", valor: f.situacoes.join(", ") });
  if (f.diasMin != null || f.diasMax != null) {
    out.push({
      rotulo: "Dias parado",
      valor: f.diasMin != null && f.diasMax != null ? `${f.diasMin} a ${f.diasMax}` : f.diasMin != null ? `≥ ${f.diasMin}` : `≤ ${f.diasMax}`,
    });
  }
  const periodo = rotuloPeriodoEntrada(f.dataEntradaDe, f.dataEntradaAte);
  if (periodo) out.push({ rotulo: "Entrada", valor: periodo });
  return out;
}
