"use client";

/**
 * I/O dos relatórios salvos (Supabase, migration 060). Toda escrita passa pelas RPCs
 * SECURITY INVOKER da 060 (o RLS faz a guarda); leituras paginadas como a Mesa.
 */
import { getSupabase } from "@/lib/data/supabase";
import { paginar } from "@/lib/mesa/paginar";
import type { AvaliacaoAA } from "@/lib/aa/custo-aa";
import type { CarroManual, EventoEstoque } from "@/lib/relatorios/membros";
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

function falha(contexto: string, e: ErroPg | null): never {
  throw new Error(mensagemErro(contexto, e));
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

/** Avaliação vigente por placa normalizada (view aa_avaliacao_vigente). */
export async function carregarAAVigente(): Promise<{ porPlaca: Map<string, AvaliacaoAA>; disponivel: boolean }> {
  try {
    const linhas = await paginar<Record<string, unknown>>(
      (de, ate) =>
        getSupabase()
          .from("aa_avaliacao_vigente")
          .select("placa_norm,aa_id,status,data_avaliacao,valor_avaliado,valor_top_dealer,confiavel")
          .order("placa_norm")
          .range(de, ate),
      "aa_avaliacao_vigente",
    );
    const porPlaca = new Map<string, AvaliacaoAA>();
    for (const r of linhas) {
      porPlaca.set(String(r.placa_norm), {
        placa_norm: String(r.placa_norm),
        aa_id: Number(r.aa_id),
        status: String(r.status),
        data_avaliacao: (r.data_avaliacao as string | null) ?? null,
        valor_avaliado: num(r.valor_avaliado),
        valor_top_dealer: num(r.valor_top_dealer),
        confiavel: r.confiavel === true,
      });
    }
    return { porPlaca, disponivel: true };
  } catch {
    // 060 não aplicada (ou sem acesso): cai tudo para NBS com selo, sem quebrar a tela.
    return { porPlaca: new Map(), disponivel: false };
  }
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

// ─── Pessoas ─────────────────────────────────────────────────────────────────

export async function usuarioAtualId(): Promise<string | null> {
  const { data } = await getSupabase().auth.getUser();
  return data.user?.id ?? null;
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
