"use client";

/**
 * PRIORIDADE FORD — Fase C
 *
 * Desde 07/12/2026 não é mais um banner: vira o chip "Ford: N subprecificados"
 * da faixa "Saúde dos dados" em /veiculos (SaudeDadosChips), que abre o
 * detalhe por loja + "Ver lista filtrada". Aqui ficam o hook e o card da loja.
 *
 * Destaca os carros subprecificados das 2 lojas Ford
 * que concentram a maior perda histórica (CIAASA FORD + NAVESA FORD AEROPORTO,
 * ~70% da perda detectada pelo Alex).
 *
 * Lógica:
 *   - Roda diagnóstico em lote nos veículos das lojas-alvo
 *   - Conta carros com status subprecificado / subprecificado_grave / negativo
 *   - Soma R$ "na mesa" = Σ (precoEsperado - precoAtual) dos subprec
 *   - Some quando totalCarros === 0
 *
 * Não exibe nada se as lojas Ford não estiverem presentes no inventário.
 */

import { useMemo } from "react";
import { useInventory } from "@/lib/store/inventory";
import { useFipeBatch } from "@/lib/fipe/useFipeBatch";
import { isFipeConfirmado } from "@/lib/fipe/batch";
import { useCautelares } from "@/lib/inventory/cautelar";
import {
  classificarVeiculo,
  contarPorModelo,
  type Classe,
} from "@/lib/pricing/classificacao";
import {
  computarDiagnosticoLista,
  type DiagnosticoStatus,
} from "@/lib/pricing/diagnostico";
import { calcularMedianasKm } from "@/lib/pricing/medianas";
import { cn, formatBRL, formatInt } from "@/lib/utils";

/** Cod_empresa das lojas Ford prioritárias (concentram ~70% da perda). */
export const LOJAS_FORD_PRIORITARIAS = [2, 31] as const;

/** Status considerados "atenção necessária" pro banner. */
const STATUS_ATENCAO: ReadonlySet<DiagnosticoStatus> = new Set([
  "subprecificado",
  "subprecificado_grave",
  "negativo",
]);

type DadosLoja = {
  cod: number;
  nome: string;
  qtCarros: number;
  qtGraves: number;
  rsNaMesa: number;
};

export type PrioridadeFordResumo = {
  totalCarros: number;
  totalRSNaMesa: number;
  lojas: DadosLoja[];
};

// ═══════════════════════════════════════════════════════════════════════════
// HOOK
// ═══════════════════════════════════════════════════════════════════════════

export function usePrioridadeFord(): PrioridadeFordResumo {
  const { veiculos, vendas, lojas } = useInventory();
  const fipeBatch = useFipeBatch();
  const cautelares = useCautelares();

  const medianas = useMemo(
    () => calcularMedianasKm(veiculos, vendas),
    [veiculos, vendas],
  );

  return useMemo<PrioridadeFordResumo>(() => {
    // Filtra só veículos das lojas Ford prioritárias (early-out se nenhuma)
    const lojasAlvo = new Set<number>(LOJAS_FORD_PRIORITARIAS);
    const veiculosFord = veiculos.filter((v) => lojasAlvo.has(v.cod_empresa));
    if (veiculosFord.length === 0) {
      return { totalCarros: 0, totalRSNaMesa: 0, lojas: [] };
    }

    // Classificação por chassi (precisa do contexto global pra contar modelos)
    const contagemModelos = contarPorModelo(veiculos);
    const classesPorChassi = new Map<string, Classe>();
    for (const v of veiculosFord) {
      const { classe } = classificarVeiculo(v, {
        contagemPorModelo: contagemModelos,
        cautelar: cautelares[v.chassi] ?? null,
      });
      classesPorChassi.set(v.chassi, classe);
    }

    // FIPE batch: chassi → precoFipe. Só matches confirmados entram — um match
    // não confirmado precifica sobre chute e é pior que não ter FIPE nenhuma.
    const fipeMap: Record<string, number> = {};
    if (fipeBatch?.items) {
      for (const [chassi, item] of Object.entries(fipeBatch.items)) {
        if (isFipeConfirmado(item)) fipeMap[chassi] = item.precoFipe;
      }
    }

    const diagnosticos = computarDiagnosticoLista({
      veiculos: veiculosFord,
      classesPorChassi,
      fipeBatch: fipeMap,
      cautelaresPorChassi: cautelares,
      medianasKmPorChave: medianas,
    });

    // Agrega por loja
    const porLoja = new Map<number, DadosLoja>();
    for (const cod of LOJAS_FORD_PRIORITARIAS) {
      porLoja.set(cod, {
        cod,
        nome: lojas[cod]?.nome?.trim() || `Loja ${cod}`,
        qtCarros: 0,
        qtGraves: 0,
        rsNaMesa: 0,
      });
    }

    let totalCarros = 0;
    let totalRSNaMesa = 0;

    for (const v of veiculosFord) {
      const diag = diagnosticos.get(v.chassi);
      if (!diag || !STATUS_ATENCAO.has(diag.status)) continue;

      const agg = porLoja.get(v.cod_empresa);
      if (!agg) continue;

      agg.qtCarros++;
      totalCarros++;

      if (diag.status === "subprecificado_grave" || diag.status === "negativo") {
        agg.qtGraves++;
      }

      // "Na mesa" = quanto o preço atual está abaixo do esperado (em R$).
      // desvioReais é negativo quando subprec → usamos abs.
      const naMesa = Math.max(0, -diag.desvioReais);
      agg.rsNaMesa += naMesa;
      totalRSNaMesa += naMesa;
    }

    // Só lojas com algo a mostrar, ordenadas por R$ na mesa
    const lojasOrdenadas = [...porLoja.values()]
      .filter((l) => l.qtCarros > 0)
      .sort((a, b) => b.rsNaMesa - a.rsNaMesa);

    return {
      totalCarros,
      totalRSNaMesa,
      lojas: lojasOrdenadas,
    };
  }, [veiculos, lojas, fipeBatch, cautelares, medianas]);
}

// ═══════════════════════════════════════════════════════════════════════════
// CARD DA LOJA (usado no detalhe do chip)
// ═══════════════════════════════════════════════════════════════════════════

export function CardLojaFord({ loja }: { loja: DadosLoja }) {
  return (
    <div className={cn(
      "flex items-start justify-between gap-3 rounded-lg border border-red-200/70 bg-white p-3 dark:border-red-900/40 dark:bg-[var(--bg-surface)]",
    )}>
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-[var(--text-strong)]" title={loja.nome}>
          {loja.nome}
        </p>
        <p className="mt-0.5 text-xs text-[var(--text-body)]">
          {formatInt(loja.qtCarros)} carro{loja.qtCarros === 1 ? "" : "s"}
          {loja.qtGraves > 0 && (
            <>
              {" · "}
              <span className="font-medium text-red-700 dark:text-red-300">
                {formatInt(loja.qtGraves)} GRAVE{loja.qtGraves === 1 ? "" : "S"}
              </span>
            </>
          )}
        </p>
      </div>
      <p className="shrink-0 text-sm font-bold tabular-nums text-red-700 dark:text-red-300">
        {formatBRL(loja.rsNaMesa)}
      </p>
    </div>
  );
}
