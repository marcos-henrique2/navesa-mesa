"use client";

/**
 * I/O dos relatórios salvos (Supabase, migration 060). Toda escrita passa pelas RPCs
 * SECURITY INVOKER da 060 (o RLS faz a guarda); leituras paginadas como a Mesa.
 */
import { getSupabase } from "@/lib/data/supabase";
import { paginar } from "@/lib/mesa/paginar";
import { normalizarPlaca } from "@/lib/utils/placa";
import { comTempoLimite } from "@/lib/relatorios/requisicao";
import type { AvaliacaoAA } from "@/lib/aa/custo-aa";
import { planejarLotesAA, sha256Hex } from "@/lib/aa/lotes-import";
import type { LinhaAA } from "@/lib/aa/parser-avaliacoes";
import type { CarroManual, EventoEstoque } from "@/lib/relatorios/membros";
import { emLotes, marcacoesCopiaveis, nomeCopia } from "@/lib/relatorios/duplicar";
import type { LinhaValor, RespostaSalvarValor } from "@/lib/relatorios/celula";

type ErroPg = { message: string; code?: string; details?: string | null; hint?: string | null };

/** Erro do banco → frase para a pessoa (nome repetido, 060 não aplicada, sem permissão). */
export function mensagemErro(contexto: string, e: ErroPg | null): string {
  const code = e?.code ?? "";
  if (code === "23505") {
    return "Já existe um relatório com esse nome. Pode ser um relatório PRIVADO de outro admin (você não o vê na lista). Escolha outro nome.";
  }
  if (code === "PGRST205" || code === "PGRST202" || code === "42P01" || code === "42883") {
    return "Os relatórios salvos ainda não estão ligados no banco (migration 060 não aplicada). Peça para aplicar a 060.";
  }
  if (code === "42501") return `${contexto}: sem permissão (só administradores).`;
  return `${contexto}: ${e?.message ?? "erro desconhecido"}`;
}

/** Erro do banco já traduzido, com o código do Postgres (ex.: 23505 = nome repetido). */
export class ErroRelatorio extends Error {
  constructor(
    mensagem: string,
    readonly code: string | null,
  ) {
    super(mensagem);
    this.name = "ErroRelatorio";
  }
}

function falha(contexto: string, e: ErroPg | null): never {
  throw new ErroRelatorio(mensagemErro(contexto, e), e?.code ?? null);
}

/** Nome repetido (23505) — pode ser relatório privado de outro admin. */
export function ehNomeRepetido(e: unknown): boolean {
  return e instanceof ErroRelatorio && e.code === "23505";
}

/** Tabela/view/função da 060 ausente (antes de aplicar): a tela degrada sem quebrar. */
export function ehAusente(e: ErroPg | null): boolean {
  return !!e && ["PGRST205", "PGRST202", "42P01", "42883"].includes(e.code ?? "");
}

const num = (v: unknown): number | null => {
  if (v == null) return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

// ─── Relatórios ──────────────────────────────────────────────────────────────

export type RelatorioSalvoRow = {
  id: string;
  nome: string;
  fonte: string;
  definicao: unknown;
  privado: boolean;
  versao: number;
  excluido_em: string | null;
  excluido_por: string | null;
  criado_em: string;
  criado_por: string | null;
  atualizado_em: string;
  atualizado_por: string | null;
};

const COLS_REL = "id,nome,fonte,definicao,privado,versao,excluido_em,excluido_por,criado_em,criado_por,atualizado_em,atualizado_por";

export async function listarRelatorios(): Promise<RelatorioSalvoRow[]> {
  const { data, error } = await getSupabase().from("relatorio_salvo").select(COLS_REL).order("atualizado_em", { ascending: false }).limit(500);
  if (error) falha("Não consegui carregar os relatórios", error);
  return (data ?? []) as RelatorioSalvoRow[];
}

export async function carregarRelatorio(id: string): Promise<RelatorioSalvoRow | null> {
  const { data, error } = await getSupabase().from("relatorio_salvo").select(COLS_REL).eq("id", id).maybeSingle();
  if (error) falha("Não consegui carregar o relatório", error);
  return (data as RelatorioSalvoRow | null) ?? null;
}

export type RespostaSalvarRelatorio = {
  status: "ok" | "sem_mudanca" | "conflito";
  criado?: boolean;
  relatorio: RelatorioSalvoRow;
};

export type PayloadSalvarRelatorio =
  | { chave_idempotencia: string; nome: string; definicao: unknown; privado: boolean }
  | { id: string; versao_esperada: number; nome?: string; definicao?: unknown; privado?: boolean };

export async function salvarRelatorio(p: PayloadSalvarRelatorio): Promise<RespostaSalvarRelatorio> {
  const { data, error } = await getSupabase().rpc("relatorio_salvar", { p });
  if (error) falha("Não consegui salvar o relatório", error);
  return data as RespostaSalvarRelatorio;
}

export async function excluirRelatorio(id: string): Promise<void> {
  const { error } = await getSupabase().rpc("relatorio_excluir", { p_id: id });
  if (error) falha("Não consegui excluir", error);
}

export async function restaurarRelatorio(id: string): Promise<void> {
  const { error } = await getSupabase().rpc("relatorio_restaurar", { p_id: id });
  if (error) falha("Não consegui restaurar", error);
}

/**
 * Duplica um relatório: definição igual, nome "(cópia)" livre (tenta o próximo se colidir com um
 * privado de outro admin), marcações de carros ainda no estoque copiadas em lotes. Valores não.
 */
export async function duplicarRelatorio(p: {
  nome: string;
  definicao: unknown;
  privado: boolean;
  manuais: Iterable<CarroManual>;
  chassisNoEstoque: ReadonlySet<string>;
  nomesUsados: Iterable<string>;
}): Promise<{ id: string; nome: string; marcacoes: number; puladas: number }> {
  const usados = [...p.nomesUsados];
  let r: RespostaSalvarRelatorio | null = null;
  let nome = "";
  for (let tentativa = 1; tentativa <= 5 && !r; tentativa++) {
    nome = nomeCopia(p.nome, usados);
    try {
      r = await salvarRelatorio({ chave_idempotencia: crypto.randomUUID(), nome, definicao: p.definicao, privado: p.privado });
    } catch (e) {
      if (!ehNomeRepetido(e) || tentativa === 5) throw e;
      usados.push(nome);
    }
  }
  const id = r!.relatorio.id;
  const todos = [...p.manuais];
  const copiar = marcacoesCopiaveis(todos, p.chassisNoEstoque);
  const falhas = await emLotes(copiar, 8, (m) => definirCarro(id, m.chassi, m.acao, m.placa));
  return { id, nome, marcacoes: copiar.length - falhas, puladas: todos.length - copiar.length + falhas };
}

// ─── Carros manuais ──────────────────────────────────────────────────────────

export type CarroManualRow = CarroManual & { relatorio_id: string };

export async function listarCarros(relatorioId?: string): Promise<CarroManualRow[]> {
  return paginar<CarroManualRow>((de, ate) => {
    let q = getSupabase().from("relatorio_carro").select("relatorio_id,chassi,acao,placa,atualizado_em,atualizado_por");
    if (relatorioId) q = q.eq("relatorio_id", relatorioId);
    return q.order("relatorio_id").order("chassi").range(de, ate);
  }, "Não consegui carregar os carros do relatório");
}

export async function definirCarro(relatorioId: string, chassi: string, acao: "incluir" | "ocultar" | null, placa: string | null): Promise<void> {
  const { error } = await getSupabase().rpc("relatorio_definir_carro", {
    p_relatorio_id: relatorioId,
    p_chassi: chassi,
    p_acao: acao,
    p_placa: placa,
  });
  if (error) falha("Não consegui alterar o carro no relatório", error);
}

// ─── Valores ─────────────────────────────────────────────────────────────────

export async function listarValores(relatorioId?: string): Promise<LinhaValor[]> {
  return paginar<LinhaValor>((de, ate) => {
    let q = getSupabase()
      .from("relatorio_valor")
      .select("relatorio_id,chassi,coluna_id,valor_num,valor_texto,versao,atualizado_em,atualizado_por");
    if (relatorioId) q = q.eq("relatorio_id", relatorioId);
    return q.order("relatorio_id").order("chassi").order("coluna_id").range(de, ate);
  }, "Não consegui carregar os valores");
}

/** Lista: só as células PREENCHIDAS dos relatórios pedidos, com o mínimo para contar e datar. */
export type ValorResumo = { relatorio_id: string; chassi: string; coluna_id: string; atualizado_em: string; atualizado_por: string | null };

export async function listarValoresPreenchidos(relatorioIds: readonly string[]): Promise<ValorResumo[]> {
  if (relatorioIds.length === 0) return [];
  return paginar<ValorResumo>(
    (de, ate) =>
      getSupabase()
        .from("relatorio_valor")
        .select("relatorio_id,chassi,coluna_id,atualizado_em,atualizado_por")
        .in("relatorio_id", [...relatorioIds])
        .or("valor_num.not.is.null,valor_texto.not.is.null")
        .order("relatorio_id")
        .order("chassi")
        .order("coluna_id")
        .range(de, ate),
    "Não consegui carregar os valores",
  );
}

export async function salvarValor(p: {
  relatorioId: string;
  chassi: string;
  colunaId: string;
  valorNum: number | null;
  valorTexto: string | null;
  versaoEsperada: number;
  placa: string | null;
}): Promise<RespostaSalvarValor> {
  const { data, error } = await getSupabase().rpc("relatorio_salvar_valor", {
    p_relatorio_id: p.relatorioId,
    p_chassi: p.chassi,
    p_coluna_id: p.colunaId,
    p_valor_num: p.valorNum,
    p_valor_texto: p.valorTexto,
    p_versao_esperada: p.versaoEsperada,
    p_placa: p.placa,
  });
  if (error) falha("Não salvou", error);
  return data as RespostaSalvarValor;
}

export async function marcarVisita(relatorioId: string): Promise<{ corte: string; primeira: boolean }> {
  const { data, error } = await getSupabase().rpc("relatorio_marcar_visita", { p_relatorio_id: relatorioId });
  if (error) falha("Não consegui marcar a visita", error);
  const r = data as { corte: string; primeira: boolean };
  return { corte: r.corte, primeira: r.primeira };
}

// ─── Históricos ──────────────────────────────────────────────────────────────

export type EventoValor = {
  id: number;
  chassi: string;
  coluna_id: string;
  coluna_label: string | null;
  placa: string | null;
  antes_num: number | null;
  depois_num: number | null;
  antes_texto: string | null;
  depois_texto: string | null;
  origem: "tela" | "sql";
  criado_em: string;
  criado_por: string | null;
};

export async function listarEventosValor(relatorioId: string, limite = 2000): Promise<EventoValor[]> {
  const { data, error } = await getSupabase()
    .from("relatorio_valor_evento")
    .select("id,chassi,coluna_id,coluna_label,placa,antes_num,depois_num,antes_texto,depois_texto,origem,criado_em,criado_por")
    .eq("relatorio_id", relatorioId)
    .order("id", { ascending: false })
    .limit(limite);
  if (error) falha("Não consegui carregar o histórico", error);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    ...(r as EventoValor),
    id: Number(r.id),
    antes_num: num(r.antes_num),
    depois_num: num(r.depois_num),
  }));
}

export type EventoCarro = {
  id: number;
  chassi: string;
  placa: string | null;
  acao_antes: string | null;
  acao_depois: string | null;
  criado_em: string;
  criado_por: string | null;
};

export async function listarEventosCarro(relatorioId: string, limite = 1000): Promise<EventoCarro[]> {
  const { data, error } = await getSupabase()
    .from("relatorio_carro_evento")
    .select("id,chassi,placa,acao_antes,acao_depois,criado_em,criado_por")
    .eq("relatorio_id", relatorioId)
    .order("id", { ascending: false })
    .limit(limite);
  if (error) falha("Não consegui carregar o histórico de carros", error);
  return ((data ?? []) as EventoCarro[]).map((r) => ({ ...r, id: Number(r.id) }));
}

/** Eventos do diff do estoque desde `desde` (vazio se a tabela ainda não existe). */
export async function listarEventosEstoque(desde: string): Promise<{ eventos: EventoEstoque[]; disponivel: boolean }> {
  const { data, error } = await getSupabase()
    .from("estoque_evento")
    .select("id,chassi,placa,tipo,campo,antes,depois,antes_texto,depois_texto,origem,criado_em")
    .gte("criado_em", desde)
    .order("id", { ascending: false })
    .limit(5000);
  if (error) {
    if (ehAusente(error)) return { eventos: [], disponivel: false };
    falha("Não consegui carregar as mudanças do estoque", error);
  }
  return {
    eventos: ((data ?? []) as Record<string, unknown>[]).map((r) => ({
      ...(r as EventoEstoque),
      id: Number(r.id),
      antes: num(r.antes),
      depois: num(r.depois),
    })),
    disponivel: true,
  };
}

export type ExecucaoDiff = { id: number; origem: string; concluido_em: string | null; iniciado_em: string; alerta: string | null };

/** Último diff do NBS ("NBS de HH:MM"); null se nunca rodou ou a 060 não existe. */
export async function ultimaExecucaoNbs(): Promise<ExecucaoDiff | null> {
  const { data, error } = await getSupabase()
    .from("estoque_diff_execucao")
    .select("id,origem,iniciado_em,concluido_em,alerta")
    .eq("origem", "nbs")
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return null;
  return (data as ExecucaoDiff | null) ?? null;
}

// ─── Auto Avaliar ────────────────────────────────────────────────────────────

const COLS_AA = "placa_norm,aa_id,status,data_avaliacao,valor_avaliado,valor_top_dealer,confiavel";
const LOTE_PLACAS = 200;

function linhaAA(r: Record<string, unknown>): AvaliacaoAA {
  return {
    placa_norm: String(r.placa_norm),
    aa_id: Number(r.aa_id),
    status: String(r.status),
    data_avaliacao: (r.data_avaliacao as string | null) ?? null,
    valor_avaliado: num(r.valor_avaliado),
    valor_top_dealer: num(r.valor_top_dealer),
    confiavel: r.confiavel === true,
  };
}

/** Busca da AA não pode segurar a tela: passou disso, cai para NBS ("AA indisponível"). */
export const TEMPO_LIMITE_AA_MS = 15_000;

export type AAVigente = { porPlaca: Map<string, AvaliacaoAA>; disponivel: boolean };

/**
 * Avaliação vigente por placa normalizada (view aa_avaliacao_vigente), só das `placas` pedidas
 * (as do estoque atual), em lotes `.in`. Nunca lança: sem a 060, sem acesso, erro ou mais de
 * `tempoLimiteMs` → `{ vazio, disponivel: false }` e tudo cai para NBS.
 */
export function carregarAAVigente(placas: readonly string[], tempoLimiteMs = TEMPO_LIMITE_AA_MS): Promise<AAVigente> {
  const ctrl = new AbortController();
  const reserva: AAVigente = { porPlaca: new Map(), disponivel: false };
  return comTempoLimite(buscarAAVigente(placas, ctrl.signal), tempoLimiteMs, reserva, () => ctrl.abort());
}

async function buscarAAVigente(placas: readonly string[], signal: AbortSignal): Promise<AAVigente> {
  const porPlaca = new Map<string, AvaliacaoAA>();
  const unicas = [...new Set(placas.map((p) => normalizarPlaca(p)).filter((p): p is string => !!p))];
  for (let i = 0; i < unicas.length; i += LOTE_PLACAS) {
    const lote = unicas.slice(i, i + LOTE_PLACAS);
    const { data, error } = await getSupabase().from("aa_avaliacao_vigente").select(COLS_AA).in("placa_norm", lote).abortSignal(signal);
    if (error) throw error;
    for (const r of (data ?? []) as Record<string, unknown>[]) porPlaca.set(String(r.placa_norm), linhaAA(r));
  }
  if (unicas.length === 0) {
    // Sem placas: só confere se a view existe (para o aviso "AA indisponível").
    const { error } = await getSupabase().from("aa_avaliacao_vigente").select("placa_norm").limit(1).abortSignal(signal);
    if (error) throw error;
  }
  return { porPlaca, disponivel: true };
}

export async function ultimoImportAA(): Promise<{ criado_em: string; arquivo_nome: string | null } | null> {
  const { data, error } = await getSupabase()
    .from("aa_avaliacao_import")
    .select("criado_em,arquivo_nome")
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return null;
  return (data as { criado_em: string; arquivo_nome: string | null } | null) ?? null;
}

export type ResultadoImportAA = {
  import_id: number;
  novo: boolean;
  lidas?: number;
  distintas?: number;
  inseridas?: number;
  atualizadas?: number;
  sem_mudanca?: number;
  diff?: unknown;
};

export async function importarAvaliacoesAA(p: {
  arquivo_nome: string;
  arquivo_sha256: string;
  linhas: unknown[];
}): Promise<ResultadoImportAA> {
  const { data, error } = await getSupabase().rpc("aa_importar_avaliacoes", { p });
  if (error) falha("Não consegui gravar as avaliações", error);
  return data as ResultadoImportAA;
}

/** Importa em lotes de `LOTE_IMPORT_AA` linhas (ver `planejarLotesAA`) e soma os resultados. */
export async function importarAvaliacoesAAEmLotes(p: {
  arquivo_nome: string;
  arquivo_sha256: string;
  linhas: readonly LinhaAA[];
  onProgresso?: (feitos: number, total: number) => void;
}): Promise<{ lotes: number; novos: number; inseridas: number; atualizadas: number }> {
  const lotes = planejarLotesAA(p.arquivo_nome, p.arquivo_sha256, p.linhas);
  let novos = 0, inseridas = 0, atualizadas = 0;
  for (let i = 0; i < lotes.length; i++) {
    const l = lotes[i]!;
    const sha = l.semente_sha ? await sha256Hex(new TextEncoder().encode(l.semente_sha)) : p.arquivo_sha256;
    const r = await importarAvaliacoesAA({ arquivo_nome: l.arquivo_nome, arquivo_sha256: sha, linhas: l.linhas });
    if (r.novo) novos++;
    inseridas += r.inseridas ?? 0;
    atualizadas += r.atualizadas ?? 0;
    p.onProgresso?.(i + 1, lotes.length);
  }
  return { lotes: lotes.length, novos, inseridas, atualizadas };
}

// ─── Pessoas ─────────────────────────────────────────────────────────────────

export async function usuarioAtualId(): Promise<string | null> {
  const { data } = await getSupabase().auth.getUser();
  return data.user?.id ?? null;
}

/**
 * Nome para assinar um registro visível a todos (ex.: "Digitado por …" na FIPE): o de
 * `perfis` (058) se houver; senão só a parte antes do @ do e-mail — o e-mail inteiro nunca.
 * Lê a sessão local (`getSession`), sem ida ao servidor de auth.
 */
export async function nomeUsuarioAtual(nomes: ReadonlyMap<string, string>): Promise<string | null> {
  const { data } = await getSupabase().auth.getSession();
  const u = data.session?.user;
  if (!u) return null;
  return nomes.get(u.id) ?? nomeDoEmail(u.email);
}

/** "marcos.jesus@navesa.com.br" → "marcos.jesus"; sem e-mail → null. */
export function nomeDoEmail(email: string | null | undefined): string | null {
  const local = email?.split("@")[0]?.trim();
  return local ? local : null;
}

/** Nomes por id (tabela `perfis` da 058); sem a 058, mapa vazio (a tela diz "Você"/"Outro admin"). */
export async function carregarNomes(): Promise<Map<string, string>> {
  const { data, error } = await getSupabase().from("perfis").select("user_id,nome").limit(200);
  const m = new Map<string, string>();
  if (error || !data) return m;
  for (const r of data as { user_id: string; nome: string | null }[]) {
    if (r.user_id && r.nome) m.set(r.user_id, r.nome);
  }
  return m;
}
