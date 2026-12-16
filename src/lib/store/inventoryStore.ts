"use client";

import { create } from "zustand";
import type { ParseResult, VeiculoParsed, SnapshotMeta } from "@/lib/parsers/nbs-xlsx";
import type { VendasParseResult, VendaParsed, VendasSnapshotMeta } from "@/lib/parsers/nbs-vendas-xlsx";
import type { CustosParseResult, CustoDetalhado, CustosMeta } from "@/lib/parsers/nbs-custos-xls";
import type { CustosEstoquePdfResult, CustosEstoquePdfMeta } from "@/lib/parsers/nbs-custos-estoque-pdf";
import { mergeVendas, mergeCustos, type MergeResultVendas, type MergeResultCustos } from "./merge";
import { listVendas, upsertVendas, clearVendas as sbClearVendas } from "@/lib/data/vendas";
import { listCustos, upsertCustos, clearCustos as sbClearCustos } from "@/lib/data/custos";
import {
  contarCustosEstoque,
  upsertCustosEstoque,
  clearCustosEstoque as sbClearCustosEstoque,
} from "@/lib/data/custos-estoque";
import { listVeiculosAtual, getMetaAtual, inserirEstoqueSnapshot, clearEstoque } from "@/lib/data/veiculos";
import { getSupabase } from "@/lib/data/supabase";
import { LOJAS_IGNORADAS, isLojaIgnorada } from "@/lib/config/lojas-ignoradas";
import {
  prepararDatasets,
  derivarVendedores,
  type LojaInfo,
  type VendedorInfo,
} from "@/lib/data/preparar-datasets";
import { decidirAcaoSessao, type EventoAuth } from "./sessao-inventario";
import { cargaSuspeita, vendasSuspeitasAposRetry } from "./carga-suspeita";

export type { LojaInfo, VendedorInfo };

export type LoadingState = "loading" | "ready" | "error";

export type UsuarioSessao = { id: string; email: string | null };

const MSG_SEM_SESSAO = "Sessão não estabelecida. Recarregue a página.";

/**
 * Geração da carga em curso. Cada `load()` e cada logout avançam o contador; uma
 * carga que termina depois disso (logout no meio, ou outra carga disparada) não
 * grava nada — evita mostrar dados de uma sessão que já acabou.
 */
let geracaoCarga = 0;

/** Estado dos dados de uma sessão zerado (logout ou troca de usuário). */
const DADOS_VAZIOS = {
  meta: null,
  veiculos: [],
  warnings: [],
  vendedores: {},
  vendasMeta: null,
  vendas: [],
  vendasWarnings: [],
  custosMeta: null,
  custosPorPlaca: {},
  custosWarnings: [],
  custosEstoqueMeta: null,
  custosEstoqueWarnings: [],
  isHydrated: false,
  loadingState: "loading",
  loadError: null,
  vendasSuspeitas: false,
} satisfies Partial<InventoryStoreState>;

export type InventoryStoreState = {
  meta: SnapshotMeta | null;
  veiculos: VeiculoParsed[];
  warnings: string[];
  lojas: Record<number, LojaInfo>;
  vendedores: Record<string, VendedorInfo>;
  vendasMeta: VendasSnapshotMeta | null;
  vendas: VendaParsed[];
  vendasWarnings: string[];
  custosMeta: CustosMeta | null;
  custosPorPlaca: Record<string, CustoDetalhado>;
  custosWarnings: string[];
  custosEstoqueMeta: CustosEstoquePdfMeta | null;
  custosEstoqueWarnings: string[];
  isHydrated: boolean;
  loadingState: LoadingState;
  loadError: string | null;
  /**
   * Vendas e custos vieram zerados com o estoque cheio, mesmo depois do retry
   * ("carga falsa" do RLS). Zero aqui NÃO é confiável: a tela de Vendas mostra
   * erro com "Tentar de novo" em vez de "nenhuma venda".
   */
  vendasSuspeitas: boolean;
  /** Usuário da sessão atual (vem do onAuthStateChange — sem ida ao servidor de Auth). */
  usuario: UsuarioSessao | null;
  /** Usuário cuja carga está pronta ou em curso (dedup de SIGNED_IN repetido). */
  usuarioCarregado: string | null;

  // Actions
  load: () => Promise<void>;
  /** Reage a um evento do `onAuthStateChange` (carrega, limpa ou ignora). */
  aoMudarSessao: (evento: EventoAuth, usuario: UsuarioSessao | null) => void;
  retry: () => void;
  setFromParse: (result: ParseResult) => Promise<void>;
  setVendasFromParse: (result: VendasParseResult) => Promise<MergeResultVendas["delta"]>; // Retorna o delta para fins de contabilidade
  setCustosFromParse: (result: CustosParseResult) => Promise<MergeResultCustos["delta"]>; // Retorna o delta
  setCustosEstoqueFromParse: (result: CustosEstoquePdfResult) => Promise<{ novos: number; substituidos: number; mantidos: number }>;
  updateLoja: (cod: number, patch: Partial<LojaInfo>) => void;
  removeLoja: (cod: number) => void;
  clear: () => Promise<void>;
  clearVendas: () => Promise<void>;
  clearCustos: () => Promise<void>;
  clearCustosEstoque: () => Promise<void>;
};

const LOJAS_KEY = "navesa-mesa:lojas-v1";
const SEED_LOJAS: Record<number, LojaInfo> = {
  2: { cod_empresa: 2, nome: "NAVESA FORD AEROPORTO", cidade: "Goiânia" },
};

function getInitialLojas(): Record<number, LojaInfo> {
  if (typeof window === "undefined") return SEED_LOJAS;
  try {
    const raw = localStorage.getItem(LOJAS_KEY);
    const parsed: Record<number, LojaInfo> = raw ? JSON.parse(raw) : SEED_LOJAS;
    for (const cod of LOJAS_IGNORADAS) {
      delete parsed[cod];
    }
    return parsed;
  } catch {
    return SEED_LOJAS;
  }
}

export const useInventoryStore = create<InventoryStoreState>((set, get) => ({
  meta: null,
  veiculos: [],
  warnings: [],
  lojas: getInitialLojas(),
  vendedores: {},
  vendasMeta: null,
  vendas: [],
  vendasWarnings: [],
  custosMeta: null,
  custosPorPlaca: {},
  custosWarnings: [],
  custosEstoqueMeta: null,
  custosEstoqueWarnings: [],
  isHydrated: false,
  loadingState: "loading",
  loadError: null,
  vendasSuspeitas: false,
  usuario: null,
  usuarioCarregado: null,

  retry: () => {
    get().load();
  },

  aoMudarSessao: (evento, usuario) => {
    const acao = decidirAcaoSessao(evento, usuario?.id ?? null, get());
    if (evento !== "SIGNED_OUT" && usuario) set({ usuario });
    if (acao === "carregar" && usuario) {
      const anterior = get().usuarioCarregado;
      if (anterior !== null && anterior !== usuario.id) {
        // Troca de usuário na mesma aba: zera os dados de A ANTES da carga de B —
        // nada de A fica visível pra B (nem na CommandPalette, fora do DataGate).
        geracaoCarga++;
        set({ ...DADOS_VAZIOS });
      }
      // Marca já (síncrono): um 2º SIGNED_IN logo em seguida não dispara outra carga.
      set({ usuarioCarregado: usuario.id });
      void get().load();
    } else if (acao === "sem-sessao") {
      set({ usuario: null, usuarioCarregado: null, loadError: MSG_SEM_SESSAO, loadingState: "error" });
    } else if (acao === "limpar") {
      geracaoCarga++;
      set({ ...DADOS_VAZIOS, usuario: null, usuarioCarregado: null });
    }
  },

  load: async () => {
    const geracao = ++geracaoCarga;
    const vigente = () => geracao === geracaoCarga;
    set({ loadingState: "loading", loadError: null });
    try {
      // 1. Sessão Supabase estabelecida? getSession lê o cookie local (sem ida ao
      // servidor de Auth): o proxy já validou o usuário neste request e o RLS
      // valida o JWT em cada consulta. Sem sessão, o RLS devolveria listas vazias.
      const sb = getSupabase();
      const { data: { session }, error: authErr } = await sb.auth.getSession();
      if (!vigente()) return;
      if (authErr || !session) {
        set({ loadError: authErr?.message ?? MSG_SEM_SESSAO, loadingState: "error" });
        return;
      }
      const user = session.user;
      set({ usuario: { id: user.id, email: user.email ?? null }, usuarioCarregado: user.id });

      // 2. Carga inicial
      // custos_estoque_detalhado (PDF de markup): só a contagem, pro status da
      // Importação manual — carro em estoque usa o sync NBS, nunca o PDF.
      const [vendasInicial, custosInicial, custosEstoqueQt, veiculosDb, metaDb] = await Promise.all([
        listVendas(),
        listCustos(),
        contarCustosEstoque(),
        listVeiculosAtual(),
        getMetaAtual(),
      ]);

      if (!vigente()) return;
      let vendasDb = vendasInicial;
      let custosDb = custosInicial;

      // 3. Detecta "carga falsa" (RLS race condition) e faz retry único após 1s
      const contagemInicial = {
        vendas: vendasDb.length,
        custos: custosDb.length,
        veiculos: veiculosDb.length,
      };
      let contagemRetry: { vendas: number; custos: number } | null = null;
      if (cargaSuspeita(contagemInicial)) {
        await new Promise<void>((resolve) => setTimeout(resolve, 1000));
        const [vendasRetry, custosRetry] = await Promise.all([listVendas(), listCustos()]);
        contagemRetry = { vendas: vendasRetry.length, custos: custosRetry.length };
        if (vendasRetry.length > 0 || custosRetry.length > 0) {
          console.warn(
            "[inventoryStore] Sessão race detectado — retry recuperou dados de vendas/custos",
          );
          vendasDb = vendasRetry;
          custosDb = custosRetry;
        }
      }

      if (!vigente()) return;

      // Filtragem + montagem: função pura compartilhada com o cérebro (src/lib/data/preparar-datasets.ts)
      const ds = prepararDatasets(
        {
          vendas: vendasDb,
          veiculos: veiculosDb,
          custos: custosDb,
          custosEstoqueQt,
          meta: metaDb,
        },
        get().lojas,
      );
      try {
        localStorage.setItem(LOJAS_KEY, JSON.stringify(ds.lojas));
      } catch {}

      set({
        vendas: ds.vendas,
        vendasMeta: ds.vendasMeta,
        vendasWarnings: [],
        vendedores: ds.vendedores,
        custosPorPlaca: ds.custosPorPlaca,
        custosMeta: ds.custosMeta,
        custosWarnings: [],
        custosEstoqueMeta: ds.custosEstoqueMeta,
        custosEstoqueWarnings: [],
        veiculos: ds.veiculos,
        meta: ds.meta,
        warnings: [],
        lojas: ds.lojas,
        isHydrated: true,
        loadingState: "ready",
        vendasSuspeitas: vendasSuspeitasAposRetry(contagemInicial, contagemRetry),
      });
    } catch (err) {
      if (!vigente()) return;
      const msg = err instanceof Error ? err.message : String(err);
      set({ loadError: msg, loadingState: "error" });
    }
  },

  setFromParse: async (result: ParseResult) => {
    // Persistimos o snapshot completo no Supabase (preserva histórico);
    // a filtragem é aplicada apenas em memória/UI.
    await inserirEstoqueSnapshot(result.veiculos, result.meta);

    const veiculosFiltrados = result.veiculos.filter((v) => !isLojaIgnorada(v.cod_empresa));
    const lojasFiltradas = result.lojas.filter((l) => !isLojaIgnorada(l.cod_empresa));

    // Auto-descoberta de lojas
    const currentLojas = get().lojas;
    const merged = { ...currentLojas };
    for (const l of lojasFiltradas) {
      const existing = merged[l.cod_empresa];
      merged[l.cod_empresa] = {
        cod_empresa: l.cod_empresa,
        nome: l.nome || existing?.nome || "",
        cidade: existing?.cidade ?? "",
      };
    }
    for (const v of veiculosFiltrados) {
      if (!merged[v.cod_empresa]) {
        merged[v.cod_empresa] = { cod_empresa: v.cod_empresa, nome: "", cidade: "" };
      }
    }
    for (const cod of LOJAS_IGNORADAS) {
      delete merged[cod];
    }
    try {
      localStorage.setItem(LOJAS_KEY, JSON.stringify(merged));
    } catch {}

    set({
      meta: result.meta,
      veiculos: veiculosFiltrados,
      warnings: result.warnings,
      lojas: merged,
    });
  },

  setVendasFromParse: async (result: VendasParseResult) => {
    const currentVendas = get().vendas;
    const currentVendasMeta = get().vendasMeta;

    // Filtra ANTES do merge — assim store nunca enxerga venda de loja ignorada
    const resultFiltrado: VendasParseResult = {
      ...result,
      vendas: result.vendas.filter((v) => !isLojaIgnorada(v.cod_empresa)),
    };

    // Merge incremental em memória
    const merged = mergeVendas(currentVendas, currentVendasMeta, resultFiltrado);

    // Sobe o lote MERGE no Supabase
    await upsertVendas(merged.vendas);

    // Auto-descoberta de lojas
    const currentLojas = get().lojas;
    const updated = { ...currentLojas };
    for (const v of resultFiltrado.vendas) {
      if (v.empresa_nome && !updated[v.cod_empresa]?.nome) {
        updated[v.cod_empresa] = { cod_empresa: v.cod_empresa, nome: v.empresa_nome, cidade: updated[v.cod_empresa]?.cidade ?? "" };
      } else if (!updated[v.cod_empresa]) {
        updated[v.cod_empresa] = { cod_empresa: v.cod_empresa, nome: v.empresa_nome ?? "", cidade: "" };
      }
    }
    for (const cod of LOJAS_IGNORADAS) {
      delete updated[cod];
    }
    try {
      localStorage.setItem(LOJAS_KEY, JSON.stringify(updated));
    } catch {}

    set({
      vendasMeta: merged.meta,
      vendas: merged.vendas,
      vendasWarnings: merged.warnings,
      vendedores: derivarVendedores(merged.vendas),
      lojas: updated,
    });

    return merged.delta;
  },

  setCustosEstoqueFromParse: async (result: CustosEstoquePdfResult) => {
    // Se a loja do PDF é ignorada, descarta tudo silenciosamente.
    if (isLojaIgnorada(result.meta.cod_empresa)) {
      return { novos: 0, substituidos: 0, mantidos: get().custosEstoqueMeta?.total_veiculos ?? 0 };
    }

    // O conteúdo da tabela não é mais carregado no browser (carro em estoque usa
    // o sync NBS) — o delta sai da contagem antes/depois do upsert por placa.
    const antes = await contarCustosEstoque();
    const { total } = await upsertCustosEstoque(result.itens, result.meta.cod_empresa);
    const depois = await contarCustosEstoque();
    const novos = Math.max(0, depois - antes);
    const substituidos = Math.max(0, total - novos);
    const mantidos = Math.max(0, antes - substituidos);

    set({
      custosEstoqueMeta: result.meta,
      custosEstoqueWarnings: result.warnings,
    });

    return { novos, substituidos, mantidos };
  },

  setCustosFromParse: async (result: CustosParseResult) => {
    const currentCustos = get().custosPorPlaca;
    const currentCustosMeta = get().custosMeta;

    const merged = mergeCustos(currentCustos, currentCustosMeta, result);

    // Sobe todos os custos no Supabase
    await upsertCustos(Object.values(merged.custosPorPlaca));

    set({
      custosMeta: merged.meta,
      custosPorPlaca: merged.custosPorPlaca,
      custosWarnings: merged.warnings,
    });

    return merged.delta;
  },

  updateLoja: (cod: number, patch: Partial<LojaInfo>) => {
    if (isLojaIgnorada(cod)) return; // loja ignorada — não persiste
    const currentLojas = get().lojas;
    const next = {
      ...currentLojas,
      [cod]: { ...(currentLojas[cod] ?? { cod_empresa: cod, nome: "", cidade: "" }), ...patch, cod_empresa: cod },
    };
    try {
      localStorage.setItem(LOJAS_KEY, JSON.stringify(next));
    } catch {}
    set({ lojas: next });
  },

  removeLoja: (cod: number) => {
    const currentLojas = get().lojas;
    const next = { ...currentLojas };
    delete next[cod];
    try {
      localStorage.setItem(LOJAS_KEY, JSON.stringify(next));
    } catch {}
    set({ lojas: next });
  },

  clear: async () => {
    await clearEstoque();
    set({ meta: null, veiculos: [], warnings: [] });
  },

  clearVendas: async () => {
    await sbClearVendas();
    // Limpeza explícita: o zero agora é real — não é mais "carga falsa".
    set({ vendasMeta: null, vendas: [], vendasWarnings: [], vendedores: {}, vendasSuspeitas: false });
  },

  clearCustos: async () => {
    await sbClearCustos();
    set({ custosMeta: null, custosPorPlaca: {}, custosWarnings: [] });
  },

  clearCustosEstoque: async () => {
    await sbClearCustosEstoque();
    set({ custosEstoqueMeta: null, custosEstoqueWarnings: [] });
  },
}));
