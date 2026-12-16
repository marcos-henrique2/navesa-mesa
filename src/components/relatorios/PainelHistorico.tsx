"use client";

/**
 * Painel lateral de histórico: valores preenchidos e carros (deste relatório) + mudanças do
 * estoque (do carro, valem em qualquer relatório). Filtro por pessoa.
 */

import { useMemo, useState } from "react";
import { X } from "lucide-react";
import { formatBRL } from "@/lib/utils";
import { nomeAutor, quandoCurto, type ContextoAutor } from "@/lib/relatorios/autoria";
import type { EventoEstoque } from "@/lib/relatorios/membros";
import type { EventoCarro, EventoValor } from "@/lib/relatorios/queries";

type Item = { id: string; em: string; por: string | null; sistema: boolean; texto: string; tipo: "valor" | "carro" | "estoque" };

const ACAO: Record<string, string> = { incluir: "adicionou", ocultar: "ocultou" };

function valorTxt(n: number | null, t: string | null): string {
  if (t != null) return t;
  if (n == null) return "vazio";
  return Number.isInteger(n) ? new Intl.NumberFormat("pt-BR").format(n) : new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2 }).format(n);
}

function textoEstoque(e: EventoEstoque): string {
  const p = e.placa ?? e.chassi;
  switch (e.tipo) {
    case "entrou":
      return `${p} entrou no estoque`;
    case "saiu":
      return `${p} saiu do estoque`;
    case "mudou_patio":
      return `${p} mudou de pátio: ${e.antes_texto ?? "?"} → ${e.depois_texto ?? "?"}`;
    case "mudou_loja":
      return `${p} mudou de loja: ${e.antes_texto ?? e.antes ?? "?"} → ${e.depois_texto ?? e.depois ?? "?"}`;
    default:
      return `${p} · ${e.campo ?? "campo"}: ${e.antes != null ? formatBRL(e.antes) : (e.antes_texto ?? "vazio")} → ${e.depois != null ? formatBRL(e.depois) : (e.depois_texto ?? "vazio")}`;
  }
}

export function PainelHistorico({
  eventosValor,
  eventosCarro,
  eventosEstoque,
  chassisDoRelatorio,
  ctx,
  onFechar,
}: {
  eventosValor: readonly EventoValor[];
  eventosCarro: readonly EventoCarro[];
  eventosEstoque: readonly EventoEstoque[];
  chassisDoRelatorio: ReadonlySet<string>;
  ctx: ContextoAutor;
  onFechar: () => void;
}) {
  const [pessoa, setPessoa] = useState<string>("todas");
  const [tipo, setTipo] = useState<"tudo" | "valor" | "estoque">("tudo");

  const itens = useMemo<Item[]>(() => {
    const out: Item[] = [];
    for (const e of eventosValor) {
      out.push({
        id: `v${e.id}`,
        em: e.criado_em,
        por: e.criado_por,
        sistema: e.origem === "sql",
        tipo: "valor",
        texto: `${e.coluna_label ?? "coluna"} ${valorTxt(e.antes_num, e.antes_texto)} → ${valorTxt(e.depois_num, e.depois_texto)} · ${e.placa ?? e.chassi}`,
      });
    }
    for (const e of eventosCarro) {
      const acao = e.acao_depois ? ACAO[e.acao_depois] ?? e.acao_depois : e.acao_antes === "ocultar" ? "trouxe de volta" : "tirou da lista manual";
      out.push({ id: `c${e.id}`, em: e.criado_em, por: e.criado_por, sistema: false, tipo: "valor", texto: `${acao} ${e.placa ?? e.chassi}` });
    }
    for (const e of eventosEstoque) {
      if (!chassisDoRelatorio.has(e.chassi)) continue;
      out.push({ id: `e${e.id}`, em: e.criado_em, por: null, sistema: true, tipo: "estoque", texto: `${textoEstoque(e)} (${e.origem.toUpperCase()})` });
    }
    return out.sort((a, b) => b.em.localeCompare(a.em));
  }, [eventosValor, eventosCarro, eventosEstoque, chassisDoRelatorio]);

  const pessoas = useMemo(() => {
    const ids = new Set<string>();
    for (const i of itens) if (i.por && !i.sistema) ids.add(i.por);
    return [...ids];
  }, [itens]);

  const visiveis = itens.filter((i) => {
    if (tipo !== "tudo" && i.tipo !== tipo) return false;
    if (pessoa === "todas") return true;
    if (pessoa === "sistema") return i.sistema;
    return !i.sistema && i.por === pessoa;
  });

  return (
    <aside className="fixed inset-y-0 right-0 z-40 flex w-full max-w-md flex-col border-l border-[var(--border-soft)] bg-[var(--bg-surface)] shadow-xl" aria-label="Histórico">
      <div className="flex items-center justify-between border-b border-[var(--border-soft)] px-4 py-3">
        <h2 className="font-bold text-[var(--text-strong)]">Histórico</h2>
        <button type="button" onClick={onFechar} aria-label="Fechar histórico" className="rounded p-1 hover:bg-[var(--bg-muted)]">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex flex-wrap gap-2 border-b border-[var(--border-soft)] px-4 py-2 text-sm">
        <select value={tipo} onChange={(e) => setTipo(e.target.value as typeof tipo)} className="rounded border border-[var(--border-base)] bg-[var(--bg-surface)] px-2 py-1" aria-label="Tipo">
          <option value="tudo">Tudo</option>
          <option value="valor">Preenchidos e carros</option>
          <option value="estoque">Estoque (NBS/FIPE/Auto Avaliar)</option>
        </select>
        <select value={pessoa} onChange={(e) => setPessoa(e.target.value)} className="rounded border border-[var(--border-base)] bg-[var(--bg-surface)] px-2 py-1" aria-label="Pessoa">
          <option value="todas">Todas as pessoas</option>
          {pessoas.map((p) => (
            <option key={p} value={p}>
              {nomeAutor(p, ctx)}
            </option>
          ))}
          <option value="sistema">Sistema (NBS/FIPE/Auto Avaliar)</option>
        </select>
      </div>
      <p className="px-4 pt-2 text-xs text-[var(--text-muted)]">O histórico de custos é do carro (vale em qualquer relatório); o dos valores preenchidos é deste relatório.</p>
      <ul className="flex-1 overflow-y-auto px-4 py-2 text-sm">
        {visiveis.map((i) => (
          <li key={i.id} className="border-b border-[var(--border-soft)] py-1.5">
            <span className="font-semibold">{i.sistema ? "Sistema" : nomeAutor(i.por, ctx)}</span> · {i.texto}
            <span className="ml-1 text-xs text-[var(--text-muted)]">{quandoCurto(i.em)}</span>
          </li>
        ))}
        {visiveis.length === 0 && <li className="py-4 text-center text-[var(--text-muted)]">Nada por aqui.</li>}
      </ul>
    </aside>
  );
}
