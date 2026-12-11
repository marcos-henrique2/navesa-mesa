"use client";

/**
 * Editor dos 6 filtros salváveis (loja, pátio, marca, situação, dias parado, data de entrada).
 * Listas aceitam vários valores (ex.: Pátio Aeroporto = AEROPORTO + OFICINA NAVESA AEROPORTO).
 */

import { ChevronRight } from "lucide-react";
import type { FiltroSalvo } from "@/lib/relatorios/filtro-salvo";
import { INPUT } from "./comum";

export type OpcoesFiltro = {
  lojas: { cod: number; nome: string }[];
  patios: string[];
  marcas: string[];
  situacoes: string[];
};

function Lista<T extends string | number>({
  titulo,
  opcoes,
  marcados,
  onChange,
  rotulo,
}: {
  titulo: string;
  opcoes: readonly T[];
  marcados: readonly T[] | undefined;
  onChange: (v: T[] | undefined) => void;
  rotulo: (v: T) => string;
}) {
  const set = new Set(marcados ?? []);
  const resumo = marcados?.length ? marcados.map(rotulo).join(", ") : "todos";
  return (
    <details className="group rounded-md border border-[var(--border-soft)]" open={!!marcados?.length}>
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm">
        <ChevronRight className="h-4 w-4 shrink-0 transition-transform group-open:rotate-90" aria-hidden="true" />
        <span className="font-medium text-[var(--text-strong)]">{titulo}</span>
        <span className="truncate text-xs text-[var(--text-muted)]">{resumo}</span>
      </summary>
      <div className="grid max-h-48 grid-cols-1 gap-x-3 overflow-y-auto px-3 pb-2 sm:grid-cols-2">
        {opcoes.map((o) => (
          <label key={String(o)} className="flex min-h-[32px] cursor-pointer items-center gap-2 text-sm text-[var(--text-body)]">
            <input
              type="checkbox"
              className="h-4 w-4 accent-[var(--brand-700)]"
              checked={set.has(o)}
              onChange={() => {
                const next = new Set(set);
                if (next.has(o)) next.delete(o);
                else next.add(o);
                const arr = opcoes.filter((x) => next.has(x));
                onChange(arr.length ? arr : undefined);
              }}
            />
            <span className="truncate">{rotulo(o)}</span>
          </label>
        ))}
        {opcoes.length === 0 && <p className="text-xs text-[var(--text-muted)]">Sem opções no estoque atual.</p>}
      </div>
    </details>
  );
}

function inteiro(s: string): number | undefined {
  const n = Number(s);
  return s.trim() !== "" && Number.isInteger(n) && n >= 0 ? n : undefined;
}

export function EditorFiltroSalvo({
  filtro,
  onChange,
  opcoes,
}: {
  filtro: FiltroSalvo;
  onChange: (f: FiltroSalvo) => void;
  opcoes: OpcoesFiltro;
}) {
  const set = <K extends keyof FiltroSalvo>(k: K, v: FiltroSalvo[K] | undefined) => {
    const next = { ...filtro };
    if (v === undefined) delete next[k];
    else next[k] = v;
    onChange(next);
  };
  // Valor salvo que não existe mais no estoque continua aparecendo (dá para desmarcar).
  const comExtras = <T,>(base: readonly T[], salvos: readonly T[] | undefined) => [...base, ...(salvos ?? []).filter((s) => !base.includes(s))];
  const nomesLoja = new Map(opcoes.lojas.map((l) => [l.cod, l.nome]));
  return (
    <div className="flex flex-col gap-2">
      <Lista
        titulo="Pátio"
        opcoes={comExtras(opcoes.patios, filtro.patios)}
        marcados={filtro.patios}
        onChange={(v) => set("patios", v)}
        rotulo={(p) => p}
      />
      <Lista
        titulo="Loja"
        opcoes={comExtras(opcoes.lojas.map((l) => l.cod), filtro.lojas)}
        marcados={filtro.lojas}
        onChange={(v) => set("lojas", v)}
        rotulo={(c) => nomesLoja.get(c) ?? `Loja ${c}`}
      />
      <Lista titulo="Marca" opcoes={comExtras(opcoes.marcas, filtro.marcas)} marcados={filtro.marcas} onChange={(v) => set("marcas", v)} rotulo={(m) => m} />
      <Lista
        titulo="Situação"
        opcoes={comExtras(opcoes.situacoes, filtro.situacoes)}
        marcados={filtro.situacoes}
        onChange={(v) => set("situacoes", v)}
        rotulo={(s) => s}
      />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label className="text-xs text-[var(--text-muted)]">
          Dias parado (mín.)
          <input className={INPUT} inputMode="numeric" value={filtro.diasMin ?? ""} onChange={(e) => set("diasMin", inteiro(e.target.value))} />
        </label>
        <label className="text-xs text-[var(--text-muted)]">
          Dias parado (máx.)
          <input className={INPUT} inputMode="numeric" value={filtro.diasMax ?? ""} onChange={(e) => set("diasMax", inteiro(e.target.value))} />
        </label>
        <label className="text-xs text-[var(--text-muted)]">
          Entrada de
          <input className={INPUT} type="date" value={filtro.dataEntradaDe ?? ""} onChange={(e) => set("dataEntradaDe", e.target.value || undefined)} />
        </label>
        <label className="text-xs text-[var(--text-muted)]">
          Entrada até
          <input className={INPUT} type="date" value={filtro.dataEntradaAte ?? ""} onChange={(e) => set("dataEntradaAte", e.target.value || undefined)} />
        </label>
      </div>
    </div>
  );
}

/** Opções a partir do estoque atual (mesmo critério dos selects da tela de Estoque). */
export function opcoesDoEstoque(
  veiculos: readonly { cod_empresa: number; patio: string; marca: string | null; descricao_situacao: string | null }[],
  nomeLoja: (cod: number) => string,
): OpcoesFiltro {
  const lojas = [...new Set(veiculos.map((v) => v.cod_empresa))].sort((a, b) => a - b);
  return {
    lojas: lojas.map((cod) => ({ cod, nome: nomeLoja(cod) })),
    patios: [...new Set(veiculos.map((v) => v.patio.trim()))].filter(Boolean).sort(),
    marcas: [...new Set(veiculos.map((v) => v.marca).filter((m): m is string => !!m))].sort(),
    situacoes: [...new Set(veiculos.map((v) => v.descricao_situacao).filter((s): s is string => !!s))].sort(),
  };
}
