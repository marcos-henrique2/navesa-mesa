"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { useInventory } from "@/lib/store/inventory";
import { useFipeBatch } from "@/lib/fipe/useFipeBatch";
import { useCautelares } from "@/lib/inventory/cautelar";
import { gerarAlertas, type Alerta, type SeveridadeAlerta } from "@/lib/analytics/insights";
import { aplicarFiltrosDrillDown } from "@/lib/navigation/drill-down";
import { cn } from "@/lib/utils";
import { Botao } from "@/components/ui/Botao";
import { StatusChip, type TomStatus } from "@/components/ui/StatusChip";
import { usePapel } from "@/lib/auth/papel-contexto";
import { rotaPermitida } from "@/lib/auth/rotas";

const COLLAPSE_LIMIT = 3;

export function AlertasOperacionais() {
  const { vendas, custosPorPlaca, veiculos, isHydrated } = useInventory();
  const fipeBatch = useFipeBatch();
  const cautelares = useCautelares();
  const [expandido, setExpandido] = useState(false);

  const alertas = useMemo(() => {
    if (!isHydrated) return [];
    return gerarAlertas(vendas, custosPorPlaca, veiculos, fipeBatch, cautelares);
  }, [vendas, custosPorPlaca, veiculos, fipeBatch, cautelares, isHydrated]);

  if (!isHydrated || alertas.length === 0) return null;

  const criticos = alertas.filter((a) => a.severidade === "critico");
  const restante = alertas.filter((a) => a.severidade !== "critico");

  // Sempre mostra os críticos. Os outros entram em "ver mais" se passar do limite.
  const visiveis = expandido
    ? alertas
    : [...criticos, ...restante.slice(0, Math.max(0, COLLAPSE_LIMIT - criticos.length))];
  const ocultos = alertas.length - visiveis.length;

  return (
    <section aria-labelledby="h-alertas" className="rounded-superficie border border-line bg-[var(--bg-surface)]">
      <div className="px-5 pt-4 pb-3">
        <h2 id="h-alertas" className="flex flex-wrap items-center gap-2 text-secao font-bold text-[var(--text-strong)]">
          <AlertTriangle className="size-4 text-warn" aria-hidden="true" />
          Alertas operacionais
          <StatusChip tom="neutro">{alertas.length}</StatusChip>
          {criticos.length > 0 && (
            <StatusChip tom="erro">
              {criticos.length} crítico{criticos.length === 1 ? "" : "s"}
            </StatusChip>
          )}
        </h2>
      </div>

      <ul>
        {visiveis.map((a) => (
          <AlertaLinha key={a.id} alerta={a} />
        ))}
      </ul>

      {(ocultos > 0 || (expandido && alertas.length > COLLAPSE_LIMIT)) && (
        <div className="border-t border-line px-3.5 py-1.5">
          {ocultos > 0 ? (
            <button
              type="button"
              onClick={() => setExpandido(true)}
              className="inline-flex min-h-7 items-center text-apoio font-semibold text-acc hover:underline focus-visible:outline-2 focus-visible:outline-acc"
            >
              Ver mais {ocultos} alerta{ocultos === 1 ? "" : "s"}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setExpandido(false)}
              className="inline-flex min-h-7 items-center text-apoio font-semibold text-acc hover:underline focus-visible:outline-2 focus-visible:outline-acc"
            >
              Recolher
            </button>
          )}
        </div>
      )}
    </section>
  );
}

const SEV: Record<SeveridadeAlerta, { rotulo: string; tom: TomStatus; losango: string }> = {
  critico: { rotulo: "Crítico", tom: "erro", losango: "bg-neg" },
  atencao: { rotulo: "Atenção", tom: "aviso", losango: "bg-warnbar" },
  info: { rotulo: "Info", tom: "info", losango: "bg-acc" },
};

/** Uma linha por alerta (`.al` do protótipo): losango de severidade, texto e UMA ação à direita. */
function AlertaLinha({ alerta }: { alerta: Alerta }) {
  const router = useRouter();
  const papel = usePapel();
  const sev = SEV[alerta.severidade];
  // Ação que leva a rota que o papel não abre (ex.: painel de Vendas para o vendedor) some:
  // o proxy só devolveria para a Visão geral.
  // Só a ROTA aqui: gravar os filtros do drill-down é efeito e fica no clique. Gravar no render
  // sobrescrevia os filtros do Estoque ainda montado durante a navegação para a Visão geral, e o
  // re-render do Estoque reiniciava o render da Visão geral (números piscando, saída de ~7 s).
  const destino = alerta.acao ? ("href" in alerta.acao ? alerta.acao.href : alerta.acao.rota) : null;
  const acao = destino && rotaPermitida(destino.split(/[?#]/)[0], papel) ? alerta.acao : undefined;
  const abrir = () => {
    if (!acao) return;
    router.push("href" in acao ? acao.href : aplicarFiltrosDrillDown(acao.rota, acao.filtros));
  };

  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3.5 border-t border-line px-5 py-[13px] max-md:grid-cols-[auto_minmax(0,1fr)] max-md:gap-2.5">
      <span className={cn("mx-1 size-[9px] shrink-0 rotate-45 rounded-[2px]", sev.losango)} aria-hidden="true" />
      <div className="min-w-0">
        <p className="text-[14.5px] font-bold text-[var(--text-strong)]">
          {alerta.titulo}{" "}
          <StatusChip tom={sev.tom} className="ml-1 align-[2px]">
            {sev.rotulo}
          </StatusChip>
        </p>
        <p className="mt-0.5 text-apoio text-[var(--text-muted)]">{alerta.detalhe}</p>
      </div>
      {acao && (
        <Botao
          tamanho="sm"
          className="max-md:col-start-2 max-md:justify-self-start"
          aria-label={`${acao.label ?? "Ver detalhes"} — ${alerta.titulo}`}
          onClick={abrir}
        >
          {acao.label ?? "Ver detalhes"}
        </Botao>
      )}
    </li>
  );
}
