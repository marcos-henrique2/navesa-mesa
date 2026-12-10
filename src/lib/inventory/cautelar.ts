"use client";

/**
 * STATUS CAUTELAR — laudo veicular preenchido manualmente pelo avaliador.
 *
 * Conforme política Auto Avaliar:
 *   - "reprovado"      → carro vai pra Classe E (sinistro/cautelar reprovado)
 *   - "com_restricao"  → desce 1 classe (recomendação pra repasse)
 *   - "aprovado"       → não afeta classificação automática (mantém o que a regra disse)
 *
 * Storage: Supabase (tabela cautelar, PK chassi). Cache em memória pra leituras
 * síncronas. Escritas são otimistas (cache + dispatch event) e persistem em background.
 */

import { useSyncExternalStore } from "react";
import {
  listCautelares,
  upsertCautelar,
  deleteCautelar,
} from "@/lib/data/cautelar";
import type { StatusCautelar } from "@/lib/inventory/cautelar-tipos";

export type { StatusCautelar };

const EVT = "navesa-mesa:cautelar-updated";

// Cache em memória (single source of truth pro hook)
let cachedMap: Record<string, StatusCautelar> = {};
let cacheSnapshot: Record<string, StatusCautelar> = cachedMap;
let loadingPromise: Promise<void> | null = null;
let loaded = false;

function notify() {
  // Cria nova referência pra useSyncExternalStore detectar mudança
  cacheSnapshot = { ...cachedMap };
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVT));
}

async function ensureLoaded(): Promise<void> {
  if (loaded) return;
  if (loadingPromise) return loadingPromise;
  loadingPromise = (async () => {
    try {
      cachedMap = await listCautelares();
      loaded = true;
      cacheSnapshot = { ...cachedMap };
      if (typeof window !== "undefined") window.dispatchEvent(new Event(EVT));
    } catch (err) {
      console.error("Falha ao carregar cautelares do Supabase:", err);
    } finally {
      loadingPromise = null;
    }
  })();
  return loadingPromise;
}

// ───── Leitura síncrona (do cache) ──────────────────────────────────────────

export function getCautelar(chassi: string): StatusCautelar | null {
  return cachedMap[chassi] ?? null;
}

/**
 * Retorna o mapa cautelar. Tipo `Readonly` previne mutação acidental do cache
 * por consumidores. Pra mutar use setCautelar.
 */
export function getAllCautelares(): Readonly<Record<string, StatusCautelar>> {
  return cachedMap;
}

// ───── Escritas (otimistas + persistência em background com rollback) ──────
//
// Padrão: capturamos o estado anterior das chaves afetadas, aplicamos no cache,
// notificamos, e disparamos a persistência. Em caso de erro, restauramos o
// estado anterior + notify() — UI volta a refletir o Supabase.

export function setCautelar(chassi: string, status: StatusCautelar | null): void {
  const previo = cachedMap[chassi]; // undefined se não existia
  if (status === null) {
    delete cachedMap[chassi];
    notify();
    deleteCautelar(chassi).catch((e) => {
      console.error("Falha ao remover cautelar (rollback aplicado):", e);
      if (previo !== undefined) cachedMap[chassi] = previo;
      notify();
    });
  } else {
    cachedMap[chassi] = status;
    notify();
    upsertCautelar(chassi, status).catch((e) => {
      console.error("Falha ao salvar cautelar (rollback aplicado):", e);
      if (previo === undefined) delete cachedMap[chassi];
      else cachedMap[chassi] = previo;
      notify();
    });
  }
}

// ───── Hook React ───────────────────────────────────────────────────────────

const EMPTY: Record<string, StatusCautelar> = {};

function readSnapshot(): Record<string, StatusCautelar> {
  return cacheSnapshot;
}

function subscribe(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  // Dispara load na primeira subscrição
  ensureLoaded();
  const onLocal = () => callback();
  window.addEventListener(EVT, onLocal);
  return () => window.removeEventListener(EVT, onLocal);
}

function getServerSnapshot(): Record<string, StatusCautelar> {
  return EMPTY;
}

/** Hook que devolve o mapa cautelar reativo a updates. */
export function useCautelares(): Record<string, StatusCautelar> {
  return useSyncExternalStore(subscribe, readSnapshot, getServerSnapshot);
}

// ───── Labels e cores pra UI ────────────────────────────────────────────────

export const CAUTELAR_LABEL: Record<StatusCautelar, string> = {
  aprovado: "Aprovado",
  com_restricao: "Com restrição",
  reprovado: "Reprovado",
};

export const CAUTELAR_ICONE: Record<StatusCautelar, string> = {
  aprovado: "✅",
  com_restricao: "⚠️",
  reprovado: "🔴",
};

export const CAUTELAR_COR: Record<StatusCautelar, { bg: string; text: string; border: string }> = {
  aprovado: {
    bg: "bg-emerald-100 dark:bg-emerald-900/40",
    text: "text-emerald-800 dark:text-emerald-300",
    border: "border-emerald-300 dark:border-emerald-800",
  },
  com_restricao: {
    bg: "bg-amber-100 dark:bg-amber-900/40",
    text: "text-amber-800 dark:text-amber-300",
    border: "border-amber-300 dark:border-amber-800",
  },
  reprovado: {
    bg: "bg-red-100 dark:bg-red-900/40",
    text: "text-red-800 dark:text-red-300",
    border: "border-red-300 dark:border-red-800",
  },
};
