"use client";

/**
 * Widget compacto pro dashboard com top 5 carros pra repasse + KPI.
 *
 * Substitui o antigo `CardRepasseDashboard` — agora com:
 *   - KPI no topo: "X carros pra repasse — R$ Y travados" + chip "Z críticos"
 *   - Top 5 carros (score desc) com botão "Subir agora" por linha
 *   - Link no rodapé: "Ver todos no estoque" → /estoque com filtro "pra repasse"
 *
 * O filtro do estoque é persistido em localStorage via `usePersistedState` —
 * setamos `veiculos:filtroRepasse` = "sim" antes de navegar.
 */

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, ArrowRight } from "lucide-react";
import { useInventory } from "@/lib/store/inventory";
import { useFipeBatch } from "@/lib/fipe/useFipeBatch";
import { useCautelares } from "@/lib/inventory/cautelar";
import {
  calcularCarrosPraRepassar,
  resumirRepasse,
  type MotivoRepasse,
} from "@/lib/analytics/carros-pra-repassar";
import { cn, formatBRL } from "@/lib/utils";
import { Botao } from "@/components/ui/Botao";
import { Placa } from "@/components/ui/Placa";
import { StatusChip } from "@/components/ui/StatusChip";
import { MarcarRepasseModal } from "@/components/repasses/MarcarRepasseModal";
import type { VeiculoParsed } from "@/lib/parsers/nbs-xlsx";

// Sincroniza com `usePersistedState`: prefixo "navesa-mesa:filtros:" + sessionStorage
const FILTRO_REPASSE_KEY = "navesa-mesa:filtros:veiculos:filtroRepasse";

export function RepassesWidget() {
  const { veiculos } = useInventory();
  const fipeBatch = useFipeBatch();
  const cautelares = useCautelares();
  const router = useRouter();
  const [veiculoSubindo, setVeiculoSubindo] = useState<VeiculoParsed | null>(null);

  const veiculosPorChassi = useMemo(() => {
    const map = new Map<string, VeiculoParsed>();
    for (const v of veiculos) map.set(v.chassi, v);
    return map;
  }, [veiculos]);

  const resumo = useMemo(() => {
    const carros = calcularCarrosPraRepassar(veiculos, fipeBatch, cautelares);
    return resumirRepasse(carros, 5);
  }, [veiculos, fipeBatch, cautelares]);

  if (resumo.total === 0) return null;

  function navegarParaEstoqueFiltrado() {
    try {
      // Mesmo formato do usePersistedState: sessionStorage + JSON.stringify(value).
      // O hook lê no próximo getSnapshot na página /veiculos.
      const raw = JSON.stringify("sim");
      window.sessionStorage.setItem(FILTRO_REPASSE_KEY, raw);
      window.dispatchEvent(new StorageEvent("storage", { key: FILTRO_REPASSE_KEY, newValue: raw }));
    } catch {
      // sessionStorage indisponível — usuário aplica filtro manualmente após chegar
    }
    router.push("/veiculos");
  }

  return (
    <section aria-labelledby="h-repasse" className="rounded-superficie border border-line bg-[var(--bg-surface)]">
      <header className="flex flex-wrap items-center gap-2 px-5 py-3.5">
        <ArrowRightLeft className="size-4 text-[var(--text-muted)]" aria-hidden="true" />
        <h2 id="h-repasse" className="text-secao font-bold text-[var(--text-strong)]">
          Carros pra repasse
        </h2>
        <StatusChip tom="aviso">{resumo.total}</StatusChip>
        {resumo.criticos > 0 && (
          <StatusChip tom="erro">
            {resumo.criticos} crítico{resumo.criticos === 1 ? "" : "s"} (bate 3)
          </StatusChip>
        )}
        <span className="ml-auto text-apoio tabular-nums text-[var(--text-muted)]">
          Capital travado: <b className="font-bold text-[var(--text-strong)]">{formatBRL(resumo.capitalTotal)}</b>
        </span>
      </header>

      <ul>
        {resumo.topN.map((c) => {
          const cor = c.score >= 75 ? "bg-negbg text-neg" : "bg-warnbg text-warn";
          const top2Motivos = c.motivos.slice(0, 2);
          return (
            <li
              key={c.chassi}
              className="grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-3.5 border-t border-line px-5 py-2.5 max-md:grid-cols-[auto_minmax(0,1fr)] max-md:gap-x-3 max-md:gap-y-2"
            >
              <span
                className={cn("grid h-7 w-[38px] place-items-center rounded-[7px] text-[13px] font-extrabold tabular-nums", cor)}
                title={`Score ${c.score}`}
              >
                {c.score}
              </span>
              <div className="min-w-0">
                <button
                  type="button"
                  onClick={() => router.push(`/veiculos/${c.chassi}`)}
                  className="max-w-full truncate text-left text-corpo font-semibold text-[var(--text-strong)] hover:text-acc hover:underline focus-visible:outline-2 focus-visible:outline-acc"
                  title="Ver detalhe do veículo"
                >
                  {c.modelo}
                </button>
                <p className="mt-0.5 flex flex-wrap items-center gap-2 text-[12.5px] text-[var(--text-muted)]">
                  {[
                    c.marca ? <span key="m">{c.marca}</span> : null,
                    c.placa ? <Placa key="p" placa={c.placa} /> : null,
                    top2Motivos.length > 0 ? <span key="mo">{top2Motivos.map(labelMotivo).join(" · ")}</span> : null,
                  ]
                    .filter((x) => x != null)
                    .flatMap((x, i) => (i === 0 ? [x] : [<span key={`s${i}`} aria-hidden="true">·</span>, x]))}
                </p>
              </div>
              <span className="text-right text-apoio tabular-nums text-[var(--text-muted)] max-md:hidden">
                {formatBRL(c.capitalTravado)}
              </span>
              <Botao
                tamanho="sm"
                className="max-md:col-start-2 max-md:justify-self-start"
                onClick={() => {
                  const v = veiculosPorChassi.get(c.chassi);
                  if (v) setVeiculoSubindo(v);
                }}
                title="Marcar pra subir pra repasse"
              >
                Marcar pra subir
              </Botao>
            </li>
          );
        })}
      </ul>

      <footer className="border-t border-line px-3.5 py-1.5">
        <button
          type="button"
          onClick={navegarParaEstoqueFiltrado}
          className="inline-flex min-h-7 items-center gap-1 text-apoio font-semibold text-acc hover:underline focus-visible:outline-2 focus-visible:outline-acc"
        >
          Ver todos no estoque <ArrowRight className="size-[13px]" aria-hidden="true" />
        </button>
      </footer>

      {veiculoSubindo && (
        <MarcarRepasseModal
          veiculo={veiculoSubindo}
          open={true}
          onClose={() => setVeiculoSubindo(null)}
        />
      )}
    </section>
  );
}

function labelMotivo(m: MotivoRepasse): string {
  switch (m.tipo) {
    case "idade":
      return `${m.anos} anos`;
    case "km":
      return `${m.km.toLocaleString("pt-BR")} km`;
    case "parado":
      return `${m.dias}d parado`;
  }
}
