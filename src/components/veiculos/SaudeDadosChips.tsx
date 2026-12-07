"use client";

import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, CircleDashed, ClipboardCheck, FileUp, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { CAUTELAR_LABEL, type StatusCautelar } from "@/lib/inventory/cautelar";
import { cn, formatBRL, formatInt } from "@/lib/utils";
import { Popover } from "@/components/ui/Popover";
import { CardLojaFord, usePrioridadeFord } from "@/components/PrioridadeFord";
import type { FipeBatchAcoes } from "./useFipeBatchAcoes";
import type { CautelarAcoes } from "./useCautelarAcoes";

/**
 * Faixa "Saúde dos dados" de /veiculos (07/12/2026): substitui o banner de
 * Prioridade Ford e os cards de status FIPE/Cautelar por chips pequenos
 * (ícone + texto, nunca só cor). Cada chip abre um popover com o detalhe e as
 * mesmas ações que os cards tinham.
 */
export function SaudeDadosChips({
  fipe,
  cautelar,
  onVerFordFiltrado,
}: {
  fipe: FipeBatchAcoes;
  cautelar: CautelarAcoes;
  onVerFordFiltrado: (codsLoja: number[]) => void;
}) {
  const ford = usePrioridadeFord();

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="font-medium text-[var(--text-muted)]">Saúde dos dados:</span>

      {ford.totalCarros > 0 && (
        <Popover
          ariaLabel="Prioridade Ford"
          triggerClassName={chipClasse("alerta")}
          trigger={
            <>
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              Ford: {formatInt(ford.totalCarros)} subprecificado{ford.totalCarros === 1 ? "" : "s"}
            </>
          }
        >
          {(fechar) => (
            <div className="space-y-3">
              <div>
                <p className="text-sm font-semibold text-[var(--text-strong)]">Prioridade Ford</p>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  <strong className="tabular-nums text-red-700 dark:text-red-300">{formatBRL(ford.totalRSNaMesa)}</strong> deixados
                  na mesa nas lojas que concentram a maior perda.
                </p>
              </div>
              <div className="space-y-2">
                {ford.lojas.map((l) => (
                  <CardLojaFord key={l.cod} loja={l} />
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  onVerFordFiltrado(ford.lojas.map((l) => l.cod));
                  fechar();
                }}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700"
              >
                Ver lista filtrada
              </button>
            </div>
          )}
        </Popover>
      )}

      <ChipFipe fipe={fipe} />
      <ChipCautelar cautelar={cautelar} />
    </div>
  );
}

type TomChip = "ok" | "parcial" | "alerta";

function chipClasse(tom: TomChip): string {
  return cn(
    "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-500)]",
    tom === "alerta" && "border-red-300 bg-red-50 text-red-800 hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200",
    tom === "parcial" && "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200",
    tom === "ok" && "border-[var(--border-soft)] bg-[var(--bg-surface)] text-[var(--text-body)] hover:bg-[var(--bg-muted)]",
  );
}

function ChipFipe({ fipe }: { fipe: FipeBatchAcoes }) {
  const { batch, rodando, progresso, erro, confirmados, totalVeiculos } = fipe;

  let tom: TomChip = "ok";
  let icone: ReactNode = <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />;
  let texto: string;
  if (rodando) {
    icone = <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />;
    texto = progresso ? `FIPE buscando ${progresso.atual}/${progresso.total}` : "FIPE buscando…";
  } else if (erro) {
    tom = "alerta";
    icone = <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />;
    texto = "FIPE: erro na busca";
  } else if (!batch) {
    tom = "parcial";
    icone = <CircleDashed className="h-3.5 w-3.5" aria-hidden="true" />;
    texto = "FIPE não buscada";
  } else {
    if (confirmados < totalVeiculos) {
      tom = "parcial";
      icone = <CircleDashed className="h-3.5 w-3.5" aria-hidden="true" />;
    }
    texto = `FIPE ${formatInt(confirmados)}/${formatInt(totalVeiculos)}`;
  }

  return (
    <Popover ariaLabel="Status da FIPE" triggerClassName={chipClasse(tom)} trigger={<>{icone}{texto}</>}>
      {(fechar) => <DetalheFipe fipe={fipe} fechar={fechar} />}
    </Popover>
  );
}

function DetalheFipe({ fipe, fechar }: { fipe: FipeBatchAcoes; fechar: () => void }) {
  const { batch, rodando, progresso, erro, confirmados, naoConfirmados, semMatch, emRevisao, idadeLabel, totalVeiculos } = fipe;
  const cobertura = totalVeiculos > 0 ? (confirmados / totalVeiculos) * 100 : 0;
  const pct = progresso && progresso.total > 0 ? (progresso.atual / progresso.total) * 100 : 0;

  return (
    <div className="space-y-3 text-xs">
      <p className="text-sm font-semibold text-[var(--text-strong)]">Preços FIPE do estoque</p>

      {rodando ? (
        <div>
          <p className="text-[var(--text-body)]">{progresso?.mensagem ?? "Buscando FIPE…"}</p>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--bg-muted)]">
            <div className="h-full bg-[var(--brand-700)] transition-all" style={{ width: `${pct}%` }} />
          </div>
          {progresso && (
            <p className="mt-1 tabular-nums text-[var(--text-muted)]">
              {progresso.atual}/{progresso.total} grupos · {progresso.matchesAteAgora} matches
              {progresso.errosAteAgora > 0 && ` · ${progresso.errosAteAgora} sem FIPE`}
            </p>
          )}
        </div>
      ) : erro ? (
        <p className="text-red-700 dark:text-red-300">{erro}</p>
      ) : !batch ? (
        <p className="text-[var(--text-body)]">
          Compara cada um dos {formatInt(totalVeiculos)} carros com a FIPE atual — leva ~2 minutos.
        </p>
      ) : (
        <ul className="space-y-1 text-[var(--text-body)]">
          <li>
            <strong className="tabular-nums">{formatInt(confirmados)}</strong> de {formatInt(totalVeiculos)} carros com FIPE
            confirmada ({cobertura.toFixed(0)}%)
          </li>
          {semMatch > 0 && <li>{formatInt(semMatch)} sem match</li>}
          {naoConfirmados > 0 && <li>{formatInt(naoConfirmados)} não confirmada{naoConfirmados === 1 ? "" : "s"}</li>}
          {emRevisao > 0 && <li>{formatInt(emRevisao)} aguardando conferência (FIPE bem acima do custo)</li>}
          <li className="text-[var(--text-muted)]">
            Última busca: {idadeLabel ?? "—"} · {formatInt(batch.totalGrupos)} grupos consultados
          </li>
        </ul>
      )}

      {!rodando && (
        <div className="flex flex-wrap gap-2 border-t border-[var(--border-soft)] pt-3">
          <button
            type="button"
            onClick={() => {
              void fipe.rodar();
              fechar();
            }}
            className="inline-flex items-center gap-1.5 rounded-md bg-[var(--brand-700)] px-3 py-1.5 font-medium text-white hover:bg-[var(--brand-800)]"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" /> {batch ? "Atualizar" : erro ? "Tentar de novo" : "Buscar FIPE"}
          </button>
          {batch && (
            <>
              <button
                type="button"
                onClick={() => {
                  fechar();
                  fipe.forcarRebusca();
                }}
                className="rounded-md border border-[var(--border-soft)] px-3 py-1.5 text-[var(--text-body)] hover:bg-[var(--bg-muted)]"
                title="Descarta o cache local da FIPE e busca tudo de novo (leva alguns minutos)"
              >
                Forçar re-busca
              </button>
              <button
                type="button"
                onClick={() => {
                  fechar();
                  fipe.limpar();
                }}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-[var(--text-subtle)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-body)]"
                title="Limpar os preços FIPE salvos"
              >
                <Trash2 className="h-3 w-3" aria-hidden="true" /> Limpar
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function ChipCautelar({ cautelar }: { cautelar: CautelarAcoes }) {
  const { semCautelar, comCautelar, total, porStatus } = cautelar;
  const tom: TomChip = semCautelar > 0 ? "parcial" : "ok";
  const icone = semCautelar > 0
    ? <CircleDashed className="h-3.5 w-3.5" aria-hidden="true" />
    : <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />;
  const texto = semCautelar > 0 ? `Cautelar ${formatInt(semCautelar)} sem definição` : "Cautelar completa";
  const cobertura = total > 0 ? (comCautelar / total) * 100 : 0;

  return (
    <Popover ariaLabel="Status do laudo cautelar" triggerClassName={chipClasse(tom)} trigger={<>{icone}{texto}</>}>
      {(fechar) => (
        <div className="space-y-3 text-xs">
          <p className="flex items-center gap-2 text-sm font-semibold text-[var(--text-strong)]">
            <ClipboardCheck className="h-4 w-4 text-[var(--brand-700)] dark:text-[var(--brand-300)]" aria-hidden="true" />
            Laudo cautelar
          </p>
          <p className="text-[var(--text-body)]">
            <strong className="tabular-nums">{formatInt(comCautelar)}</strong> de {formatInt(total)} carros com cautelar
            definida ({cobertura.toFixed(0)}%)
          </p>
          {comCautelar > 0 && (
            <p className="flex flex-wrap gap-3 text-[var(--text-muted)]">
              {(["aprovado", "com_restricao", "reprovado"] as StatusCautelar[]).map((s) =>
                porStatus[s] > 0 ? (
                  <span key={s}>
                    <span className="font-semibold tabular-nums">{porStatus[s]}</span> {CAUTELAR_LABEL[s].toLowerCase()}
                  </span>
                ) : null,
              )}
            </p>
          )}
          <div className="flex flex-wrap gap-2 border-t border-[var(--border-soft)] pt-3">
            <button
              type="button"
              onClick={() => {
                fechar();
                cautelar.escolherPlanilha();
              }}
              disabled={cautelar.importando}
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-soft)] px-3 py-1.5 text-[var(--text-body)] hover:bg-[var(--bg-muted)] disabled:opacity-50"
            >
              <FileUp className="h-3.5 w-3.5" aria-hidden="true" /> {cautelar.importando ? "Importando…" : "Importar planilha"}
            </button>
            {semCautelar > 0 && (
              <button
                type="button"
                onClick={() => {
                  fechar();
                  cautelar.aprovarTodos();
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-700"
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Marcar {formatInt(semCautelar)} como Aprovado
              </button>
            )}
          </div>
        </div>
      )}
    </Popover>
  );
}
