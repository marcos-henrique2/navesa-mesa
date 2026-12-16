"use client";

import { FiltroRapido } from "@/components/ui/FiltroRapido";
import { opcoesVendedorRapido, recorteAtivo, type RecorteRapido } from "@/lib/export/vendas-matriz/filtro-rapido";
import type { LinhaVendaMatriz, OrigemChave } from "@/lib/export/vendas-matriz/tipos";
import { formatInt } from "@/lib/utils";

const TODOS = "";

/** "BRUNA DE SOUZA MARTINS" → "Bruna M." (nome inteiro fica no leitor de tela da lista abaixo). */
export function nomeChip(nome: string): string {
  const p = nome.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (p.length === 0) return nome;
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  return p.length === 1 ? cap(p[0]) : `${cap(p[0])} ${p[p.length - 1].charAt(0).toUpperCase()}.`;
}
type ValorOrigem = OrigemChave | typeof TODOS;

const OPCOES_ORIGEM: readonly { valor: ValorOrigem; label: string }[] = [
  { valor: TODOS, label: "Todas" },
  { valor: "proprio", label: "Próprio" },
  { valor: "outras", label: "Outras lojas" },
  { valor: "naoIdentificada", label: "Não ident." },
];

const ROTULO_ORIGEM: Record<OrigemChave, string> = { proprio: "Próprio", outras: "Outras lojas", naoIdentificada: "Não identificada" };

/**
 * Filtro rápido do topo das abas Resumo, Evolução, Vendedores e Margens (`fbarHtml` do
 * protótipo). Só escolhe as linhas; os números do recorte saem das mesmas contas do painel.
 */
export function BarraRecorte({
  linhasMes,
  qtdRecorte,
  recorte,
  onRecorte,
}: {
  /** Todas as vendas do mês (os chips e a contagem "N de M" usam o mês inteiro). */
  linhasMes: LinhaVendaMatriz[];
  qtdRecorte: number;
  recorte: RecorteRapido;
  onRecorte: (r: RecorteRapido) => void;
}) {
  const vendedores = opcoesVendedorRapido(linhasMes, recorte.vendedor);
  const opcoesVendedor = [
    { valor: TODOS, label: "Todos" },
    ...vendedores.map((v) => ({ valor: v.chave, label: v.rotulo.startsWith("Auto Avaliar") ? "Auto Avaliar" : v.chave.startsWith("__") ? v.rotulo : nomeChip(v.rotulo), contagem: v.qtd })),
  ];
  const ativo = recorteAtivo(recorte);
  const nomeVendedor = recorte.vendedor != null ? vendedores.find((v) => v.chave === recorte.vendedor)?.rotulo ?? recorte.vendedor : null;

  return (
    <section aria-label="Filtro rápido: vale para os números e gráficos desta aba" className="grid gap-2 rounded-superficie border border-line bg-[var(--bg-surface)] px-3.5 py-3">
      <div className="flex min-w-0 items-start gap-2.5">
        <span id="recorte-vendedor" className="w-[76px] shrink-0 pt-2 text-rotulo font-bold text-[var(--text-muted)]">
          Vendedor
        </span>
        <FiltroRapido
          opcoes={opcoesVendedor}
          valor={recorte.vendedor ?? TODOS}
          onChange={(v) => onRecorte({ ...recorte, vendedor: v === TODOS ? null : v })}
          ariaLabel="Vendedor"
          className="min-w-0"
        />
      </div>
      <div className="flex min-w-0 items-start gap-2.5">
        <span className="w-[76px] shrink-0 pt-2 text-rotulo font-bold text-[var(--text-muted)]">Origem</span>
        <FiltroRapido
          opcoes={OPCOES_ORIGEM}
          valor={recorte.origem ?? TODOS}
          onChange={(v) => onRecorte({ ...recorte, origem: v === TODOS ? null : v })}
          ariaLabel="Origem do estoque"
          className="min-w-0"
        />
      </div>
      {ativo && (
        <p role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-apoio text-[var(--text-muted)]">
          <span>
            Recorte:{" "}
            <b className="text-[var(--text-strong)]">{[nomeVendedor, recorte.origem ? ROTULO_ORIGEM[recorte.origem] : null].filter(Boolean).join(" · ")}</b>
            {" — "}
            <b className="text-[var(--text-strong)] tabular-nums">{formatInt(qtdRecorte)}</b> de {formatInt(linhasMes.length)} vendas. Os números e gráficos desta aba
            seguem o recorte (a comparação usa o mesmo recorte no mês anterior). O Excel continua com o mês inteiro.
          </span>
          <button
            type="button"
            onClick={() => onRecorte({ vendedor: null, origem: null })}
            className="font-semibold text-acc underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-acc"
          >
            Limpar recorte
          </button>
        </p>
      )}
    </section>
  );
}
