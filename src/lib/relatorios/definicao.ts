/**
 * DEFINIÇÃO DE UM RELATÓRIO SALVO (PURO). Espelha `relatorio_salvo.definicao` (060) e as regras
 * de `relatorio_validar_definicao` no banco, para o erro aparecer na tela antes de ir ao banco.
 *
 * Regras (decisões do Marcos, 11/12/2026; Loja opcional desde 17/12/2026):
 *   - Placa é obrigatória. Loja é opcional: só entra se for escolhida e, quando entra, vem em
 *     1º com a Placa logo depois; sem Loja, a Placa é a 1ª (em todo relatório salvo e no export).
 *   - Coluna preenchível tem id uuid estável: renomear não perde valor nem histórico.
 *   - Remover preenchível = arquivar (valores ficam; dá para restaurar).
 *   - Tipo travado quando a coluna já tem valor. Sem valor: moeda ↔ número troca direto;
 *     texto ↔ número/moeda vira coluna NOVA (o banco não deixa um id trocar de família).
 *   - Avisos por coluna moeda: "avisar se ficar abaixo de <outra coluna>".
 */
import { getColuna, type ColunaKey } from "@/lib/export/colunas-estoque";
import { lerFiltroSalvo, type FiltroSalvo, type LeituraFiltro } from "@/lib/relatorios/filtro-salvo";

export const SCHEMA_DEFINICAO = 1;
export const LIMITE_PREENCHIVEIS = 15;
export const LIMITE_COLUNAS = 60;
export const LIMITE_LABEL = 80;
export const LIMITE_NOME = 120;

export type FormatoPreenchivel = "moeda" | "numero" | "texto";
export type ModoRelatorio = "automatico" | "fixo";

export type RefAviso = { tipo: "catalogo"; key: ColunaKey } | { tipo: "preenchivel"; id: string };
export type AvisoColuna = { tipo: "abaixo_de"; ref: RefAviso };

export type ColunaCatalogoSalva = { tipo: "catalogo"; key: ColunaKey; labelOverride?: string };
export type ColunaPreenchivelSalva = {
  tipo: "preenchivel";
  id: string;
  label: string;
  formato: FormatoPreenchivel;
  arquivada?: boolean;
  avisos?: AvisoColuna[];
};
export type ColunaSalva = ColunaCatalogoSalva | ColunaPreenchivelSalva;

export type DefinicaoRelatorio = {
  schemaVersion: 1;
  modo: ModoRelatorio;
  filtros: FiltroSalvo;
  colunas: ColunaSalva[];
  totais: { incluirTotais: boolean; incluirMedia: boolean };
  /** Coluna "Última alteração" na grade (ligada por padrão). */
  mostrarUltimaAlteracao?: boolean;
};

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type LeituraDefinicao =
  | { ok: true; def: DefinicaoRelatorio; filtro: LeituraFiltro }
  | { ok: false; erro: string };

function lerAvisos(raw: unknown): AvisoColuna[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: AvisoColuna[] = [];
  for (const a of raw) {
    if (!a || typeof a !== "object") continue;
    const o = a as Record<string, unknown>;
    const ref = o.ref as Record<string, unknown> | undefined;
    if (o.tipo !== "abaixo_de" || !ref) continue;
    if (ref.tipo === "catalogo" && typeof ref.key === "string" && getColuna(ref.key as ColunaKey)) {
      out.push({ tipo: "abaixo_de", ref: { tipo: "catalogo", key: ref.key as ColunaKey } });
    } else if (ref.tipo === "preenchivel" && typeof ref.id === "string") {
      out.push({ tipo: "abaixo_de", ref: { tipo: "preenchivel", id: ref.id } });
    }
  }
  return out;
}

/**
 * Lê a definição do banco. Coluna de catálogo desconhecida = erro (não some em silêncio).
 * O filtro é lido à parte: erro de filtro não impede abrir (a grade mostra o erro e deixa
 * corrigir o filtro), mas impede montar a lista automática.
 */
export function lerDefinicao(raw: unknown): LeituraDefinicao {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, erro: "Definição do relatório corrompida." };
  const o = raw as Record<string, unknown>;
  if (o.schemaVersion !== SCHEMA_DEFINICAO) {
    return { ok: false, erro: `Relatório salvo com o formato ${String(o.schemaVersion)}, que esta versão não sabe abrir. Atualize a página.` };
  }
  if (!Array.isArray(o.colunas) || o.colunas.length === 0) return { ok: false, erro: "Relatório sem colunas." };
  const colunas: ColunaSalva[] = [];
  for (const c of o.colunas) {
    const r = (c ?? {}) as Record<string, unknown>;
    if (r.tipo === "catalogo") {
      if (typeof r.key !== "string" || !getColuna(r.key as ColunaKey)) {
        return { ok: false, erro: `A coluna "${String(r.key)}" não existe mais no catálogo do estoque. Avise o suporte.` };
      }
      colunas.push({
        tipo: "catalogo",
        key: r.key as ColunaKey,
        ...(typeof r.labelOverride === "string" && r.labelOverride.trim() ? { labelOverride: r.labelOverride } : {}),
      });
    } else if (r.tipo === "preenchivel") {
      if (typeof r.id !== "string" || !RE_UUID.test(r.id) || typeof r.label !== "string" || !["moeda", "numero", "texto"].includes(String(r.formato))) {
        return { ok: false, erro: "Coluna preenchível inválida na definição." };
      }
      const avisos = lerAvisos(r.avisos);
      colunas.push({
        tipo: "preenchivel",
        id: r.id,
        label: r.label,
        formato: r.formato as FormatoPreenchivel,
        ...(r.arquivada === true ? { arquivada: true } : {}),
        ...(avisos && avisos.length ? { avisos } : {}),
      });
    } else {
      return { ok: false, erro: `Tipo de coluna desconhecido (${String(r.tipo)}).` };
    }
  }
  const totais = (o.totais ?? {}) as Record<string, unknown>;
  const filtro = lerFiltroSalvo(o.filtros);
  const def: DefinicaoRelatorio = {
    schemaVersion: 1,
    modo: o.modo === "fixo" ? "fixo" : "automatico",
    filtros: filtro.ok ? filtro.filtro : ((o.filtros ?? { versao: 1 }) as FiltroSalvo),
    colunas,
    totais: { incluirTotais: totais.incluirTotais !== false, incluirMedia: totais.incluirMedia !== false },
    mostrarUltimaAlteracao: o.mostrarUltimaAlteracao !== false,
  };
  return { ok: true, def, filtro };
}

const ehCat = (c: ColunaSalva | undefined, k: ColunaKey) => c?.tipo === "catalogo" && c.key === k;

/**
 * Colunas fixas no início: Loja (só se foi escolhida) e Placa (sempre; entra se faltar).
 * As demais seguem na ordem recebida.
 */
export function ordenarColunasFixas(colunas: readonly ColunaSalva[]): ColunaSalva[] {
  const loja = colunas.find((c) => ehCat(c, "loja"));
  const placa = colunas.find((c) => ehCat(c, "placa")) ?? { tipo: "catalogo", key: "placa" };
  return [...(loja ? [loja] : []), placa, ...colunas.filter((c) => !ehCat(c, "loja") && !ehCat(c, "placa"))];
}

const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Sugestão de tipo pelo nome (só sugestão; o usuário escolhe no modal). */
export function sugerirFormato(label: string): FormatoPreenchivel {
  const l = norm(label);
  if (/(valor|minimo|compre|preco|webmotors|fipe|custo|r\$|oferta|lance)/.test(l)) return "moeda";
  if (/(^km\b|\bkm$|quilometr|dias|qtd|quantidade)/.test(l)) return "numero";
  return "texto";
}

/** Avisos padrão: "Compre já" < "Valor mínimo" e "Valor mínimo" < Custo total sem Forplan. */
export function sugerirAvisos(colunas: readonly ColunaSalva[]): ColunaSalva[] {
  const prs = colunas.filter((c): c is ColunaPreenchivelSalva => c.tipo === "preenchivel" && c.formato === "moeda");
  const minimo = prs.find((c) => /minimo/.test(norm(c.label)));
  const compre = prs.find((c) => /compre/.test(norm(c.label)));
  return colunas.map((c) => {
    if (c.tipo !== "preenchivel" || c.formato !== "moeda" || (c.avisos && c.avisos.length)) return c;
    if (compre && minimo && c.id === compre.id) return { ...c, avisos: [{ tipo: "abaixo_de", ref: { tipo: "preenchivel", id: minimo.id } }] };
    if (minimo && c.id === minimo.id) {
      return { ...c, avisos: [{ tipo: "abaixo_de", ref: { tipo: "catalogo", key: "custo_total_sem_forplan_aa" } }] };
    }
    return c;
  });
}

export type NovaColunaPreenchivel = { label: string; formato: FormatoPreenchivel };

/**
 * Monta a definição a partir do modal do Estoque. `ordem` = tokens "col:<key>" / "pre:<índice>"
 * (índice em `preenchiveis`); sem `ordem`, catálogo na ordem recebida e preenchíveis no fim.
 */
export function criarDefinicao(p: {
  colunasCatalogo: readonly ColunaKey[];
  preenchiveis: readonly NovaColunaPreenchivel[];
  ordem?: readonly string[];
  filtro: FiltroSalvo;
  modo: ModoRelatorio;
  gerarId: () => string;
}): DefinicaoRelatorio {
  const prs: ColunaPreenchivelSalva[] = p.preenchiveis.map((x) => ({
    tipo: "preenchivel",
    id: p.gerarId(),
    label: x.label.trim(),
    formato: x.formato,
  }));
  const cats: ColunaCatalogoSalva[] = p.colunasCatalogo.map((key) => ({ tipo: "catalogo", key }));
  let seq: ColunaSalva[];
  if (p.ordem && p.ordem.length) {
    const usados = new Set<ColunaSalva>();
    seq = [];
    for (const t of p.ordem) {
      let c: ColunaSalva | undefined;
      if (t.startsWith("col:")) c = cats.find((x) => x.key === t.slice(4));
      else if (t.startsWith("pre:")) c = prs[Number(t.slice(4))];
      if (c && !usados.has(c)) { usados.add(c); seq.push(c); }
    }
    for (const c of [...cats, ...prs]) if (!usados.has(c)) seq.push(c);
  } else {
    seq = [...cats, ...prs];
  }
  return {
    schemaVersion: 1,
    modo: p.modo,
    filtros: p.filtro,
    colunas: sugerirAvisos(ordenarColunasFixas(seq)),
    totais: { incluirTotais: true, incluirMedia: true },
    mostrarUltimaAlteracao: true,
  };
}

export function colunasPreenchiveis(def: DefinicaoRelatorio, incluirArquivadas = false): ColunaPreenchivelSalva[] {
  return def.colunas.filter((c): c is ColunaPreenchivelSalva => c.tipo === "preenchivel" && (incluirArquivadas || !c.arquivada));
}

/** Colunas visíveis na grade/export (sem as arquivadas), na ordem da definição. */
export function colunasVisiveis(def: DefinicaoRelatorio): ColunaSalva[] {
  return def.colunas.filter((c) => c.tipo === "catalogo" || !c.arquivada);
}

export function rotuloColuna(c: ColunaSalva): string {
  if (c.tipo === "preenchivel") return c.label;
  return c.labelOverride ?? getColuna(c.key)?.label ?? c.key;
}

const ehTexto = (f: FormatoPreenchivel) => f === "texto";

/**
 * Valida a edição de colunas (mesmas regras do banco + as da tela). Devolve a lista de erros
 * (vazia = pode salvar). `temValor(id)` = a coluna tem alguma célula preenchida.
 */
export function validarEdicaoColunas(
  antes: DefinicaoRelatorio | null,
  depois: DefinicaoRelatorio,
  temValor: (id: string) => boolean = () => false,
): string[] {
  const erros: string[] = [];
  const cols = depois.colunas;
  if (cols.length === 0) erros.push("O relatório precisa de pelo menos uma coluna.");
  if (cols.length > LIMITE_COLUNAS) erros.push(`No máximo ${LIMITE_COLUNAS} colunas.`);
  if (!cols.some((c) => ehCat(c, "placa"))) {
    erros.push("A coluna Placa é obrigatória.");
  } else if (cols.some((c) => ehCat(c, "loja"))) {
    if (!(ehCat(cols[0], "loja") && ehCat(cols[1], "placa"))) erros.push("Loja tem de ser a 1ª coluna e Placa a 2ª.");
  } else if (!ehCat(cols[0], "placa")) {
    erros.push("Sem Loja, a Placa tem de ser a 1ª coluna.");
  }
  const ativas = colunasPreenchiveis(depois);
  if (ativas.length > LIMITE_PREENCHIVEIS) erros.push(`No máximo ${LIMITE_PREENCHIVEIS} colunas preenchíveis.`);
  const vistos = new Set<string>();
  for (const c of colunasPreenchiveis(depois, true)) {
    const l = c.label.trim();
    if (l.length < 1 || l.length > LIMITE_LABEL) erros.push(`Nome de coluna precisa ter de 1 a ${LIMITE_LABEL} letras.`);
    if (!RE_UUID.test(c.id)) erros.push(`Coluna "${l}" com id inválido.`);
    if (!c.arquivada) {
      const k = norm(l);
      if (vistos.has(k)) erros.push(`Há duas colunas chamadas "${l}".`);
      vistos.add(k);
    }
  }
  const ids = colunasPreenchiveis(depois, true).map((c) => c.id);
  if (new Set(ids).size !== ids.length) erros.push("Id de coluna repetido.");
  const keys = cols.filter((c): c is ColunaCatalogoSalva => c.tipo === "catalogo").map((c) => c.key);
  if (new Set(keys).size !== keys.length) erros.push("Coluna do estoque repetida.");
  if (antes) {
    for (const a of colunasPreenchiveis(antes, true)) {
      const n = colunasPreenchiveis(depois, true).find((x) => x.id === a.id);
      if (!n) {
        erros.push(`A coluna "${a.label}" não pode ser apagada: use Remover (fica arquivada com os valores).`);
      } else if (n.formato !== a.formato && temValor(a.id)) {
        erros.push(`"${a.label}" já tem valores: o tipo não pode mudar.`);
      } else if (ehTexto(n.formato) !== ehTexto(a.formato)) {
        erros.push(`"${a.label}": troca entre texto e número só como coluna nova.`);
      }
    }
  }
  return erros;
}

/**
 * Troca o tipo de uma preenchível na edição. Com valor = recusa (null). Sem valor:
 * moeda ↔ número troca direto; texto ↔ número/moeda arquiva a antiga e cria uma nova no
 * mesmo lugar (mesmo nome, id novo), porque o banco não deixa o id trocar de família.
 */
export function trocarFormato(
  colunas: readonly ColunaSalva[],
  id: string,
  formato: FormatoPreenchivel,
  temValor: boolean,
  gerarId: () => string,
): ColunaSalva[] | null {
  const i = colunas.findIndex((c) => c.tipo === "preenchivel" && c.id === id);
  if (i < 0) return null;
  const c = colunas[i] as ColunaPreenchivelSalva;
  if (c.formato === formato) return [...colunas];
  if (temValor) return null;
  const out = [...colunas];
  if (ehTexto(c.formato) === ehTexto(formato)) {
    out[i] = { ...c, formato, ...(formato === "moeda" ? {} : { avisos: undefined }) };
    return out.map((x) => (x.tipo === "preenchivel" && x.avisos === undefined ? semAvisosVazios(x) : x));
  }
  const nova: ColunaPreenchivelSalva = { tipo: "preenchivel", id: gerarId(), label: c.label, formato };
  out.splice(i, 1, nova);
  out.push({ ...c, arquivada: true });
  return out;
}

function semAvisosVazios(c: ColunaPreenchivelSalva): ColunaPreenchivelSalva {
  const { avisos, ...resto } = c;
  return avisos && avisos.length ? c : resto;
}
