"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useInventory, nomeOuCodigo } from "@/lib/store/inventory";
import { agregarMargem } from "@/lib/analytics/margem";
import { aplicarFiltrosDrillDown } from "@/lib/navigation/drill-down";
import { filtrosDrillEstoque, ordenarPor, type DirecaoOrdem } from "@/lib/visao/visao-geral";
import { cn, formatDecimal } from "@/lib/utils";
import { Tabela, Th, Td, type Ordenacao } from "@/components/ui/Tabela";
import type { VeiculoParsed } from "@/lib/parsers/nbs-xlsx";
import type { VendaParsed } from "@/lib/parsers/nbs-vendas-xlsx";

type Tone = "good" | "warn" | "bad" | "neutral";

type LojaStats = {
  cod: number;
  loja: string;
  estoqueQt: number;
  estoqueValor: number;
  diasPatioMedio: number;
  diasPatioTone: Tone;
  margemPct: number;
  margemTone: Tone;
  /** Carros em estoque há mais de 60 dias com aquisição > R$ 80k — proxy de capital travado. */
  subprecQt: number;
  subprecTone: Tone;
};

type ColunaOrdem = "loja" | "estoque" | "dias" | "margem" | "subprec";

const VALOR_ORDEM: Record<ColunaOrdem, (s: LojaStats) => string | number | null> = {
  loja: (s) => s.loja,
  estoque: (s) => s.estoqueQt,
  dias: (s) => (s.diasPatioMedio === 0 ? null : s.diasPatioMedio),
  margem: (s) => (s.margemTone === "neutral" ? null : s.margemPct),
  subprec: (s) => (s.estoqueQt === 0 ? null : s.subprecQt),
};

export function HeatmapLojas() {
  const { veiculos, vendas, custosPorPlaca, lojas } = useInventory();
  const router = useRouter();
  // null = ordem de sempre (custo do estoque, maior primeiro).
  const [ordem, setOrdem] = useState<{ coluna: ColunaOrdem; direcao: DirecaoOrdem } | null>(null);

  const stats = useMemo<LojaStats[]>(() => {
    // Chave canônica: cod_empresa (estável entre vendas e veículos).
    // Veículos não têm empresa_nome no Supabase — só vendas têm.
    // Mapa cod_empresa → nome derivado de vendas (fallback pra "Loja X" se desconhecido).
    const nomePorCod = new Map<number, string>();
    for (const v of vendas) {
      if (typeof v.cod_empresa === "number" && v.empresa_nome && !nomePorCod.has(v.cod_empresa)) {
        nomePorCod.set(v.cod_empresa, v.empresa_nome);
      }
    }

    const map = new Map<number, { veiculos: VeiculoParsed[]; vendas: VendaParsed[] }>();
    for (const v of veiculos) {
      if (typeof v.cod_empresa !== "number") continue;
      const cur = map.get(v.cod_empresa) ?? { veiculos: [], vendas: [] };
      cur.veiculos.push(v);
      map.set(v.cod_empresa, cur);
    }
    for (const v of vendas) {
      if (typeof v.cod_empresa !== "number") continue;
      const cur = map.get(v.cod_empresa) ?? { veiculos: [], vendas: [] };
      cur.vendas.push(v);
      map.set(v.cod_empresa, cur);
    }

    const result: LojaStats[] = [];
    for (const [cod, grupo] of map.entries()) {
      const loja = nomeOuCodigo(lojas, cod) || nomePorCod.get(cod) || `Loja ${cod}`;
      const estoqueQt = grupo.veiculos.length;
      const estoqueValor = grupo.veiculos.reduce((s, v) => s + (v.valor_aquisicao ?? 0), 0);

      const diasArr = grupo.veiculos.map((v) => v.dias_patio ?? 0).filter((d) => d > 0);
      const diasPatioMedio = diasArr.length > 0 ? diasArr.reduce((a, b) => a + b, 0) / diasArr.length : 0;
      const diasPatioTone: Tone =
        diasPatioMedio === 0 ? "neutral" :
        diasPatioMedio < 45 ? "good" :
        diasPatioMedio < 75 ? "warn" : "bad";

      const aggVendas = agregarMargem(grupo.vendas, custosPorPlaca);
      const margemPct = aggVendas.margemPct;
      const margemTone: Tone =
        aggVendas.qt === 0 ? "neutral" :
        margemPct > 5 ? "good" :
        margemPct > 0 ? "warn" : "bad";

      // proxy de subprec: estoque parado caro
      const subprecQt = grupo.veiculos.filter((v) =>
        (v.dias_patio ?? 0) > 60 && (v.valor_aquisicao ?? 0) > 80000
      ).length;
      const subprecPct = estoqueQt > 0 ? (subprecQt / estoqueQt) * 100 : 0;
      const subprecTone: Tone =
        estoqueQt === 0 ? "neutral" :
        subprecPct < 10 ? "good" :
        subprecPct < 25 ? "warn" : "bad";

      result.push({
        cod,
        loja,
        estoqueQt,
        estoqueValor,
        diasPatioMedio,
        diasPatioTone,
        margemPct,
        margemTone,
        subprecQt,
        subprecTone,
      });
    }

    return result.sort((a, b) => b.estoqueValor - a.estoqueValor);
  }, [veiculos, vendas, custosPorPlaca, lojas]);

  if (stats.length === 0) return null;

  const linhas = ordem ? ordenarPor(stats, VALOR_ORDEM[ordem.coluna], ordem.direcao) : stats;
  const ordenar = (coluna: ColunaOrdem) =>
    setOrdem((o) =>
      o?.coluna === coluna
        ? { coluna, direcao: o.direcao === "asc" ? "desc" : "asc" }
        : { coluna, direcao: coluna === "loja" ? "asc" : "desc" },
    );
  const th = (coluna: ColunaOrdem): { ordenacao: Ordenacao | null; onOrdenar: () => void } => ({
    ordenacao: ordem?.coluna === coluna ? (ordem.direcao === "asc" ? "ascending" : "descending") : null,
    onOrdenar: () => ordenar(coluna),
  });
  const abrirLoja = (s: LojaStats) => {
    if (s.estoqueQt === 0) return;
    router.push(aplicarFiltrosDrillDown("/veiculos", filtrosDrillEstoque({ filtroLoja: String(s.cod) })));
  };

  return (
    <section aria-labelledby="h-lojas" className="rounded-superficie border border-line bg-[var(--bg-surface)]">
      <div className="px-5 pt-4 pb-3">
        <h2 id="h-lojas" className="text-secao font-bold text-[var(--text-strong)]">Visão por loja</h2>
        <p className="mt-0.5 text-apoio text-[var(--text-muted)]">
          Quanto mais vermelho, mais atenção precisa · clique numa loja para ver o estoque dela
        </p>
      </div>

      <Tabela clicavel rotulo="Visão por loja" className="[&_td]:px-2 [&_th]:px-2">
        <thead>
          <tr>
            <Th {...th("loja")}>Loja</Th>
            <Th alinhar="direita" {...th("estoque")}>Estoque</Th>
            <Th alinhar="centro" {...th("dias")}>Dias em estoque</Th>
            <Th alinhar="centro" {...th("margem")}>Margem NBS</Th>
            <Th alinhar="centro" {...th("subprec")}>Subprec</Th>
          </tr>
        </thead>
        <tbody>
          {linhas.map((s) => (
            <tr
              key={s.cod}
              tabIndex={s.estoqueQt > 0 ? 0 : undefined}
              aria-label={s.estoqueQt > 0 ? `Ver estoque da loja ${s.loja}` : undefined}
              onClick={() => abrirLoja(s)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  abrirLoja(s);
                }
              }}
              className="focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-acc"
            >
              <Td className="font-semibold text-[var(--text-strong)]">{s.loja}</Td>
              <Td alinhar="direita" className="text-[var(--text-body)]">{s.estoqueQt} carros</Td>
              <Cell tone={s.diasPatioTone} label={s.diasPatioMedio === 0 ? "—" : `${Math.round(s.diasPatioMedio)}d`} />
              <Cell tone={s.margemTone} label={s.margemTone === "neutral" ? "—" : `${formatDecimal(s.margemPct, 1)}%`} />
              <Cell tone={s.subprecTone} label={s.estoqueQt === 0 ? "—" : `${s.subprecQt}`} />
            </tr>
          ))}
        </tbody>
      </Tabela>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 pt-3 pb-4 text-rotulo text-[var(--text-muted)]">
        <Legenda tone="good" label="OK" />
        <Legenda tone="warn" label="Atenção" />
        <Legenda tone="bad" label="Crítico" />
        <Legenda tone="neutral" label="Sem dados" />
      </div>
    </section>
  );
}

const TOM_CELULA: Record<Tone, string> = {
  good: "bg-posbg text-pos",
  warn: "bg-warnbg text-warn",
  bad: "bg-negbg text-neg",
  neutral: "bg-surf2 text-[var(--text-muted)]",
};

function Cell({ tone, label }: { tone: Tone; label: string }) {
  return (
    <Td alinhar="centro">
      <span className={cn("inline-flex min-w-[52px] items-center justify-center rounded-[7px] px-2 py-[3px] text-[12.5px] font-bold", TOM_CELULA[tone])}>
        {label}
      </span>
    </Td>
  );
}

function Legenda({ tone, label }: { tone: Tone; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn("size-2.5 rounded-[3px]", TOM_CELULA[tone])} aria-hidden="true" />
      {label}
    </span>
  );
}
