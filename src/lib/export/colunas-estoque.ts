/**
 * CATÁLOGO DE COLUNAS EXPORTÁVEIS DO ESTOQUE (puro / testável)
 *
 * Fonte única de verdade pro Relatório de Estoque Customizável: define TODAS as
 * colunas que o Marcos pode escolher exportar, cada uma com seu label pt-BR,
 * formato visual (texto/numero/moeda/km/ano) e um getter que extrai o valor cru
 * de um VeiculoParsed.
 *
 * Só inclui campos que o VeiculoParsed REALMENTE tem (mais a margem derivada de
 * preço − aquisição). Campos que dependem de fontes externas (FIPE, batch) NÃO
 * entram aqui — o catálogo é puro e não depende de hooks/estado.
 *
 * Colunas em branco (ex. "Observações", "Anotações" ou qualquer nome que o
 * Marcos digitar no modal) NÃO estão no catálogo: são especiais (sempre em
 * branco, sem getter) e são tratadas à parte pelo gerador via `colunasBranco`
 * (ver `construirDefEstoque` em `relatorio/estoque.ts`).
 */

import type { VeiculoParsed } from "@/lib/parsers/tipos-nbs";
import type { ColunaAgregacao, ColunaDef } from "@/lib/export/relatorio/tipos";
import { calcularCustoReal } from "@/lib/export/custo-real";
import { calcularCustoAA, type AvaliacaoAA } from "@/lib/aa/custo-aa";

/**
 * Veículo enriquecido com o nome da loja já resolvido (como o gerencial usa) e,
 * opcionalmente, o preço FIPE já resolvido (batch) — quem monta a lista resolve
 * `fipe` ANTES, com o mesmo critério do Vendas Matriz (só preenche quando
 * `plausibilidadeVerificada === true`).
 *
 * Custos detalhados vêm SÓ do sync NBS (`veiculos.custo_*`). O fallback pro PDF
 * manual "Custos de Veículos em Estoque" (upload de 21/10/2026, nunca mais
 * atualizado) foi removido em 07/12/2026 — exportava números de outubro.
 */
export type VeiculoExportavel = VeiculoParsed & {
  empresa_nome?: string | null;
  fipe?: number | null;
  /**
   * FIPE só quando `isFipeConfirmado` (score ≥ 0,6, plausibilidade, referência, preço > 0).
   * Coluna nova `fipe_confirmada`; a `fipe` antiga continua com o critério de sempre.
   */
  fipe_confirmada?: number | null;
  /** Avaliação vigente do Auto Avaliar por placa (view `aa_avaliacao_vigente`), se houver. */
  aa?: AvaliacaoAA | null;
  /**
   * RENAVAM (tabela `veiculo_renavam`, 066, SÓ ADMIN no RLS). Só vem preenchido quando quem monta
   * a lista buscou (admin, coluna marcada). O cérebro nunca preenche.
   */
  renavam?: string | null;
  /** `veiculo_renavam.renavam_valido`: false = formato/dígito verificador errado no NBS. */
  renavam_valido?: boolean | null;
};

/**
 * Formato visual da coluna no XLSX. Subconjunto do `ColunaFormato` do contrato
 * genérico (`relatorio/tipos`) — o estoque só usa estes 5. Mantido local pra não
 * quebrar consumidores que fazem `Record<ColunaFormato, …>` com estas 5 chaves.
 */
export type ColunaFormato = "texto" | "numero" | "moeda" | "km" | "ano";

export type ColunaKey =
  | "loja"
  | "placa"
  | "chassi"
  | "renavam"
  | "marca"
  | "modelo"
  | "ano_fabricacao"
  | "ano_modelo"
  | "ano"
  | "km"
  | "cor_externa"
  | "combustivel"
  | "dias_patio"
  | "valor_aquisicao"
  | "custo_total"
  | "preco_venda"
  | "margem"
  | "descricao_situacao"
  | "patio"
  | "valoriza"
  | "custo_real"
  | "fipe"
  | "custo_revisoes"
  | "custo_forplan"
  | "custo_holdback"
  | "custo_acessorios"
  | "custo_impostos"
  | "custo_comissoes"
  | "custo_adm"
  | "custo_despesas_gerais"
  | "custo_detalhado_total"
  | "fipe_confirmada"
  | "custo_real_aa"
  | "valoriza_aa"
  | "custo_total_sem_forplan_aa"
  | "fonte_custo";

/**
 * Agrupamento visual das colunas no modal (metadado — NÃO afeta a ordem de
 * exportação no XLSX, que segue sempre a ordem de `COLUNAS_ESTOQUE`).
 */
export type GrupoColuna =
  | "identificacao"
  | "localizacao_status"
  | "custos"
  | "custos_detalhados"
  | "venda_margem";

/** Ordem canônica dos grupos no modal. */
export const GRUPOS_ESTOQUE: readonly GrupoColuna[] = [
  "identificacao",
  "localizacao_status",
  "custos",
  "custos_detalhados",
  "venda_margem",
];

/** Rótulo pt-BR de cada grupo, pro header colapsável do modal. */
export const GRUPO_LABEL: Readonly<Record<GrupoColuna, string>> = {
  identificacao: "Identificação",
  localizacao_status: "Localização e status",
  custos: "Custos",
  custos_detalhados: "Custos detalhados (Oracle)",
  venda_margem: "Venda e margem",
};

/** Valor cru que um getter pode retornar (sem `any`). */
export type ValorColuna = string | number | null;

export type ColunaEstoque = {
  key: ColunaKey;
  label: string;
  formato: ColunaFormato;
  /** Como a coluna participa das linhas TOTAIS/MÉDIA do motor genérico. */
  agregacao: ColunaAgregacao;
  getValor: (v: VeiculoExportavel) => ValorColuna;
  /** Grupo visual no modal (metadado — não entra no XLSX). */
  grupo: GrupoColuna;
  /**
   * Indicador de confiança exibido no modal (ícone + tooltip), quando a
   * coluna merece aviso. Ausente = confiança alta/média, sem aviso.
   *  - "baixa": a categoria tem fonte mapeada no Oracle (CODIGO_CUSTO ou
   *    coluna direta), mas veio zerada em toda a amostra testada até agora
   *    (sem exemplo não-zero pra confirmar o valor, só a ausência de erro).
   *  - "nao_apurado": a coluna pode vir em BRANCO (não R$ 0,00) — ainda não
   *    existe fórmula de cálculo definida pra essa categoria.
   *  - "parcial": é uma SOMA de categorias com confiança desigual (ex.:
   *    `custo_detalhado_total` mistura categorias confirmadas com "baixa" —
   *    HoldBack/Acessórios/ADM) — o total pode estar subestimado mesmo sem
   *    nenhuma categoria individual estar "errada".
   *  - "diverge_relatorio": a coluna TEM fonte real e confirmada no Oracle
   *    (não vem zerada), mas o valor que ela soma é um custo DIFERENTE do que
   *    o relatório nativo NBS "Custos de Veículos em Estoque" mostra na
   *    coluna de mesmo nome — confirmado em 05/10/2026 (migration 046) que
   *    esse valor é CALCULADO pelo motor do relatório (dado fiscal fora das
   *    tabelas que o sync Oracle consegue ler), não soma de lançamentos.
   *    Diferente de "baixa" (onde a fonte pode estar certa mas só não foi
   *    confirmada por falta de exemplo não-zero): aqui já sabemos que a fonte
   *    mapeada mede outra coisa. ATUALIZADO 22/10/2026: nenhuma coluna do
   *    catálogo usa mais este valor — Forplan e Impostos passaram a ler
   *    direto do cálculo oficial NBS (ver notas nas colunas abaixo). Mantido
   *    no tipo por ser histórico/pode voltar a ser necessário.
   */
  confianca?: "baixa" | "nao_apurado" | "parcial" | "diverge_relatorio";
  /**
   * Coluna só para admin (ex.: RENAVAM, 066). Não é oferecida a quem não é admin nem ao cérebro
   * (`COLUNAS_ESTOQUE_PUBLICAS`); o valor é buscado à parte, só quando a coluna está marcada.
   */
  somenteAdmin?: true;
};

/** "2021/2022", ou "2022" quando fabricação = modelo (reuso: Mesa de precificação). */
export function fmtAno(fab: number | null, mod: number | null): string | null {
  if (fab != null && mod != null) return fab === mod ? String(mod) : `${fab}/${mod}`;
  if (mod != null) return String(mod);
  if (fab != null) return String(fab);
  return null;
}

/**
 * Catálogo na ordem canônica em que as colunas devem aparecer no relatório.
 * O gerador respeita essa ordem ao montar o XLSX.
 */
export const COLUNAS_ESTOQUE: readonly ColunaEstoque[] = [
  { key: "loja", label: "Loja", formato: "texto", agregacao: "nenhuma", grupo: "localizacao_status", getValor: (v) => v.empresa_nome ?? null },
  { key: "placa", label: "Placa", formato: "texto", agregacao: "nenhuma", grupo: "identificacao", getValor: (v) => v.placa },
  { key: "chassi", label: "Chassi", formato: "texto", agregacao: "nenhuma", grupo: "identificacao", getValor: (v) => v.chassi },
  // RENAVAM: só admin (066). O valor vem de `veiculo_renavam` (buscado à parte, em lote, só com a
  // coluna marcada — ver src/lib/relatorios/renavam.ts); sem ele, "—". No Excel vai só o valor.
  { key: "renavam", label: "Renavam", formato: "texto", agregacao: "nenhuma", grupo: "identificacao", somenteAdmin: true, getValor: (v) => v.renavam ?? null },
  { key: "marca", label: "Marca", formato: "texto", agregacao: "nenhuma", grupo: "identificacao", getValor: (v) => v.marca },
  { key: "modelo", label: "Modelo", formato: "texto", agregacao: "nenhuma", grupo: "identificacao", getValor: (v) => v.modelo },
  // Ano é UMA opção só, no formato que a concessionária usa: "2021/2022" (fabricação/modelo),
  // ou "2022" quando os dois coincidem. Antes existiam três checkboxes — "Ano fabricação",
  // "Ano modelo" e "Ano" —, e o rótulo "Ano" não deixava claro que era o combinado: quem
  // queria os dois marcava "Ano modelo" e recebia só um. Uma opção, sem ambiguidade.
  { key: "ano", label: "Ano/Modelo", formato: "texto", agregacao: "nenhuma", grupo: "identificacao", getValor: (v) => fmtAno(v.ano_fabricacao, v.ano_modelo) },
  { key: "km", label: "KM", formato: "km", agregacao: "media", grupo: "identificacao", getValor: (v) => v.km },
  { key: "cor_externa", label: "Cor", formato: "texto", agregacao: "nenhuma", grupo: "identificacao", getValor: (v) => v.cor_externa },
  { key: "combustivel", label: "Combustível", formato: "texto", agregacao: "nenhuma", grupo: "identificacao", getValor: (v) => v.combustivel },
  { key: "dias_patio", label: "Dias parado", formato: "numero", agregacao: "media", grupo: "localizacao_status", getValor: (v) => v.dias_patio },
  { key: "valor_aquisicao", label: "Custo de entrada", formato: "moeda", agregacao: "soma", grupo: "custos", getValor: (v) => v.valor_aquisicao },
  { key: "valoriza", label: "Valoriza (ganhos indiretos)", formato: "moeda", agregacao: "soma", grupo: "custos", getValor: (v) => v.valoriza },
  // custo_real = Custo de entrada − Valoriza — mesma fórmula do Vendas Matriz
  // (calcularDerivadosLinha, campo custoReal), extraída pra custo-real.ts pra
  // garantir que os dois relatórios nunca divirjam. Sem indicador de confiança.
  { key: "custo_real", label: "Custo Real (Entrada − Valoriza)", formato: "moeda", agregacao: "soma", grupo: "custos", getValor: (v) => calcularCustoReal(v.valor_aquisicao, v.valoriza) },
  { key: "custo_total", label: "Custo total", formato: "moeda", agregacao: "soma", grupo: "custos", getValor: (v) => v.custo_total },
  // Colunas AA/NBS (relatórios salvos, doc relatorios-salvos §3): fonte única = avaliação
  // confiável do Auto Avaliar; sem ela, NBS. Cálculo em centavos (src/lib/aa/custo-aa.ts).
  { key: "custo_real_aa", label: "Custo real sem valoriza (AA/NBS)", formato: "moeda", agregacao: "soma", grupo: "custos", getValor: (v) => calcularCustoAA(v).custoReal },
  { key: "valoriza_aa", label: "Valoriza (AA/NBS)", formato: "moeda", agregacao: "soma", grupo: "custos", getValor: (v) => calcularCustoAA(v).valoriza },
  { key: "custo_total_sem_forplan_aa", label: "Custo total sem Forplan (AA/NBS)", formato: "moeda", agregacao: "soma", grupo: "custos", getValor: (v) => calcularCustoAA(v).custoTotalSemForplan },
  { key: "fonte_custo", label: "Fonte do custo", formato: "texto", agregacao: "nenhuma", grupo: "custos", getValor: (v) => calcularCustoAA(v).fonte },
  // fipe: só vem preenchido quando quem monta a lista de veículos resolveu o
  // batch FIPE (ver VeiculoExportavel.fipe) — o catálogo só lê o campo, não
  // busca o preço. `null` quando não há FIPE confirmado pra esse chassi.
  { key: "fipe", label: "FIPE", formato: "moeda", agregacao: "soma", grupo: "venda_margem", getValor: (v) => v.fipe ?? null },
  { key: "fipe_confirmada", label: "FIPE (confirmada)", formato: "moeda", agregacao: "soma", grupo: "venda_margem", getValor: (v) => v.fipe_confirmada ?? null },
  { key: "preco_venda", label: "Preço de venda", formato: "moeda", agregacao: "soma", grupo: "venda_margem", getValor: (v) => v.preco_venda },
  {
    key: "margem",
    label: "Margem",
    formato: "moeda",
    agregacao: "soma",
    grupo: "venda_margem",
    getValor: (v) =>
      v.preco_venda != null && v.valor_aquisicao != null ? v.preco_venda - v.valor_aquisicao : null,
  },
  { key: "descricao_situacao", label: "Status", formato: "texto", agregacao: "nenhuma", grupo: "localizacao_status", getValor: (v) => v.descricao_situacao },
  { key: "patio", label: "Localização", formato: "texto", agregacao: "nenhuma", grupo: "localizacao_status", getValor: (v) => v.patio.trim() || null },
  // custo_revisoes: FALLBACK MANUAL adicionado em 07/10/2026 — auditoria de
  // 628 carros (PDF nativo × Supabase) achou 29 casos (4,6%) onde o
  // automático diverge do PDF real (ex. placa RBV7G98: automático=R$230,
  // PDF real=R$0). Mesmo padrão das outras categorias "baixa" (HoldBack/
  // Acessórios/Comissões): automático sempre-número prevalece quando ≠0,
  // cai pro manual (upload do PDF) quando automático vier 0.
  // ATUALIZADO 22/10/2026: fonte agora é o cálculo oficial NBS
  // (PKG_MARKUP_VEIC.CALCULAR_MARKUP_ESTOQUE, ver docs/sync-custos-markup-acesso.md),
  // validado ao centavo contra o relatório nativo em produção — confiança/
  // fallback manual removidos.
  { key: "custo_revisoes", label: "Revisões", formato: "moeda", agregacao: "soma", grupo: "custos_detalhados", getValor: (v) => v.custo_revisoes },
  // PDF oficial de 08/10/2026: CUSTO_FORPLAN_FINAL diverge em 276/287 carros.
  // O relatório simula o Forplan vigente; o valor final gravado não o reproduz.
  // Priorizar o PDF quando disponível, inclusive zero; sem ele, indicar divergência.
  //
  // ATUALIZADO 22/10/2026: fonte agora é o cálculo oficial NBS
  // (PKG_MARKUP_VEIC.CALCULAR_MARKUP_ESTOQUE, ver docs/sync-custos-markup-acesso.md),
  // validado ao centavo contra o relatório nativo em produção — confiança/
  // fallback manual removidos.
  { key: "custo_forplan", label: "Forplan", formato: "moeda", agregacao: "soma", grupo: "custos_detalhados", getValor: (v) => v.custo_forplan },
  // HoldBack / Acessórios / ADM: leem SÓ o sync (cálculo oficial NBS). O
  // fallback pro PDF manual "Custos de Veículos em Estoque" foi removido em
  // 07/12/2026 (último upload 21/10/2026, nunca mais atualizado — exportava
  // números de outubro). Confiança "baixa": fonte mapeada, mas sempre 0 no
  // sync hoje (HoldBack sem evidência nenhuma; ADM tinha valor no PDF de
  // outubro em 71 carros do estoque e vem 0 no sync — fonte não confirmada).
  { key: "custo_holdback", label: "HoldBack", formato: "moeda", agregacao: "soma", grupo: "custos_detalhados", confianca: "baixa", getValor: (v) => v.custo_holdback },
  { key: "custo_acessorios", label: "Acessórios", formato: "moeda", agregacao: "soma", grupo: "custos_detalhados", confianca: "baixa", getValor: (v) => v.custo_acessorios },
  // custo_impostos: até 22/10/2026 o automático divergia do relatório nativo
  // e o PDF manual tinha prioridade (migrations 046/048). Desde então a fonte é
  // o cálculo oficial NBS (PKG_MARKUP_VEIC.CALCULAR_MARKUP_ESTOQUE, ver
  // docs/sync-custos-markup-acesso.md), validado ao centavo — lê direto, sem
  // confiança nem fallback manual.
  { key: "custo_impostos", label: "Impostos", formato: "moeda", agregacao: "soma", grupo: "custos_detalhados", getValor: (v) => v.custo_impostos },
  // ATUALIZADO 22/10/2026: fonte agora é o cálculo oficial NBS
  // (PKG_MARKUP_VEIC.CALCULAR_MARKUP_ESTOQUE, ver docs/sync-custos-markup-acesso.md),
  // validado ao centavo contra o relatório nativo em produção — confiança/
  // fallback manual removidos.
  { key: "custo_comissoes", label: "Comissões", formato: "moeda", agregacao: "soma", grupo: "custos_detalhados", getValor: (v) => v.custo_comissoes },
  // RECLASSIFICADO 22/10/2026: era "nao_apurado" ("nenhuma fórmula definida"),
  // mas o cálculo oficial NBS TEM fórmula mapeada pra ADM (COD_CUSTO=8,
  // "Despesas ADM") — só que, igual HoldBack/Acessórios, nunca vimos exemplo
  // não-zero pra confirmar o valor na prática. Passa pra "baixa" (mesma
  // categoria de HoldBack/Acessórios: fonte mapeada, sem confirmação de valor
  // não-zero). fallbackManual continua.
  { key: "custo_adm", label: "ADM", formato: "moeda", agregacao: "soma", grupo: "custos_detalhados", confianca: "baixa", getValor: (v) => v.custo_adm ?? null },
  // ATUALIZADO 22/10/2026: fonte agora é o cálculo oficial NBS
  // (PKG_MARKUP_VEIC.CALCULAR_MARKUP_ESTOQUE, ver docs/sync-custos-markup-acesso.md),
  // validado ao centavo contra o relatório nativo em produção — confiança/
  // fallback manual removidos.
  { key: "custo_despesas_gerais", label: "Despesas Gerais", formato: "moeda", agregacao: "soma", grupo: "custos_detalhados", getValor: (v) => v.custo_despesas_gerais },
  // custo_detalhado_total: soma das OUTRAS 7 categorias (exclui Forplan —
  // esclarecido pelo Marcos em 05/10/2026: Forplan é custo FINANCEIRO (floor
  // plan), conceitualmente diferente do "custo que o carro teve"; continua
  // tendo sua própria coluna, só não entra nesta soma). ADM null conta como 0
  // (senão a coluna ficaria "—" pra quase todo carro). Todas as parcelas vêm
  // direto do sync (07/12/2026: sem fallback manual), então o total sempre
  // bate com a soma das colunas individuais. Confiança "parcial": mistura
  // categorias confirmadas com HoldBack/Acessórios/ADM (confiança baixa).
  {
    key: "custo_detalhado_total",
    label: "Custos detalhados (total, sem Forplan)",
    formato: "moeda",
    agregacao: "soma",
    grupo: "custos_detalhados",
    confianca: "parcial",
    getValor: (v) =>
      (v.custo_revisoes ?? 0) +
      (v.custo_holdback ?? 0) +
      (v.custo_acessorios ?? 0) +
      (v.custo_impostos ?? 0) +
      (v.custo_comissoes ?? 0) +
      (v.custo_adm ?? 0) +
      (v.custo_despesas_gerais ?? 0),
  },
];

/** Catálogo sem as colunas só de admin: o que o cérebro (e quem não é admin) pode pedir. */
export const COLUNAS_ESTOQUE_PUBLICAS: readonly ColunaEstoque[] = COLUNAS_ESTOQUE.filter((c) => !c.somenteAdmin);

/** Colunas do catálogo que a pessoa pode escolher: admin vê todas; os demais, só as públicas. */
export function colunasOferecidas(ehAdmin: boolean): readonly ColunaEstoque[] {
  return ehAdmin ? COLUNAS_ESTOQUE : COLUNAS_ESTOQUE_PUBLICAS;
}

/** Tira de uma seleção as colunas só de admin quando a pessoa não é admin (ordem preservada). */
export function semColunasRestritas<K extends ColunaKey>(keys: readonly K[], ehAdmin: boolean): K[] {
  return ehAdmin ? [...keys] : keys.filter((k) => !getColuna(k)?.somenteAdmin);
}

/**
 * Catálogo no formato do MOTOR GENÉRICO (key → ColunaDef<VeiculoExportavel>).
 * Cada `ColunaEstoque` é estruturalmente um `ColunaDef` (formato é subconjunto,
 * `getValor` de 1 arg é compatível com a assinatura de 2 args). Usado por
 * `montarRelatorio` na Fatia A.
 */
export const CATALOGO_ESTOQUE: ReadonlyMap<string, ColunaDef<VeiculoExportavel>> = new Map(
  COLUNAS_ESTOQUE.map((c) => [c.key, c]),
);

/**
 * Colunas de referência que decidem quais grupos abrem expandidos (ver
 * `gruposAbertosPorDefault`). Não são mais pré-marcadas no modal (11/12/2026):
 * o relatório customizado começa com tudo desmarcado.
 */
export const COLUNAS_DEFAULT: readonly ColunaKey[] = [
  "placa",
  "marca",
  "modelo",
  "ano",
  "km",
  "dias_patio",
  "valor_aquisicao",
  "preco_venda",
  "margem",
];

const COLUNA_POR_KEY: ReadonlyMap<ColunaKey, ColunaEstoque> = new Map(
  COLUNAS_ESTOQUE.map((c) => [c.key, c]),
);

/** Resolve uma coluna pela key. Retorna undefined se não existir no catálogo. */
export function getColuna(key: ColunaKey): ColunaEstoque | undefined {
  return COLUNA_POR_KEY.get(key);
}

/**
 * Normaliza texto pra comparação de busca: remove acentos (NFD + strip dos
 * diacríticos) e passa pra minúsculas. Pura e testável — usada tanto no
 * label da coluna quanto no termo digitado, pra "forplan" bater com "Forplan"
 * e "comissões" bater com "comissoes".
 */
export function normalizarBusca(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/** Testa se o label da coluna corresponde ao termo de busca (vazio = sempre true). */
export function colunaCorrespondeABusca(coluna: ColunaEstoque, termo: string): boolean {
  const alvo = normalizarBusca(termo.trim());
  if (alvo === "") return true;
  return normalizarBusca(coluna.label).includes(alvo);
}

/**
 * Um grupo "abre sozinho" (sem busca ativa) se tiver pelo menos uma coluna
 * marcada em `COLUNAS_DEFAULT` por padrão. Com as defaults atuais, isso abre
 * Identificação/Localização e status/Custos/Venda e margem e deixa só
 * "Custos detalhados (Oracle)" fechado (nenhuma default pertence a ele).
 */
export function grupoAbrePorDefault(
  grupo: GrupoColuna,
  defaults: readonly ColunaKey[] = COLUNAS_DEFAULT,
): boolean {
  return COLUNAS_ESTOQUE.some((c) => c.grupo === grupo && defaults.includes(c.key));
}

/** Conjunto dos grupos que devem começar expandidos (ver `grupoAbrePorDefault`). */
export function gruposAbertosPorDefault(
  defaults: readonly ColunaKey[] = COLUNAS_DEFAULT,
): ReadonlySet<GrupoColuna> {
  return new Set(GRUPOS_ESTOQUE.filter((g) => grupoAbrePorDefault(g, defaults)));
}
