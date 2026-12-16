import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";
import type { EtapaFunil, FunilLeads as Funil } from "@/lib/leads/funil";
import type { StatusRelacionamento } from "@/lib/leads/leads";

/** Cor do número por etapa (protótipo): só 4 tons de token, o resto na cor do texto. */
const COR_NUMERO: Partial<Record<StatusRelacionamento, string>> = {
  novo: "text-acc",
  negociando: "text-warn",
  fechou: "text-pos",
  perdido: "text-neg",
};

/**
 * Funil horizontal dos Leads: Novos → Contatados → Responderam → Negociando → Fecharam, com a
 * taxa de passagem entre etapas, e Perdidos à parte. Cada etapa é um botão que filtra a lista
 * (clicar de novo na mesma volta para Todos). A barrinha vai do valor antigo ao novo quando
 * a contagem muda (300 ms; sem movimento com menos movimento).
 */
export function FunilLeads({
  funil,
  filtro,
  onEtapa,
}: {
  funil: Funil;
  filtro: StatusRelacionamento | "todos";
  onEtapa: (status: StatusRelacionamento) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Funil de leads, clique para filtrar"
      className="flex items-stretch overflow-x-auto rounded-superficie border border-line bg-[var(--bg-surface)] p-1.5"
    >
      {funil.etapas.map((e) => (
        <Etapa key={e.status} etapa={e} ativa={filtro === e.status} onClick={() => onEtapa(e.status)} comTaxa />
      ))}
      <span aria-hidden="true" className="m-2 w-px flex-none bg-line" />
      <Etapa etapa={funil.perdidos} ativa={filtro === "perdido"} onClick={() => onEtapa("perdido")} />
    </div>
  );
}

function Etapa({
  etapa,
  ativa,
  onClick,
  comTaxa = false,
}: {
  etapa: EtapaFunil;
  ativa: boolean;
  onClick: () => void;
  comTaxa?: boolean;
}) {
  const perdido = etapa.status === "perdido";
  return (
    <>
      {comTaxa && etapa.etapaAnterior != null && (
        <span
          className="grid w-11 flex-none self-center justify-items-center px-0.5 text-rotulo text-[var(--text-muted)]"
          title={`dos que chegaram em ${etapa.etapaAnterior}`}
        >
          <ArrowRight aria-hidden="true" className="size-3.5 text-line2" />
          <b className="text-[12.5px] text-[var(--text-strong)]">
            {etapa.taxaPassagem == null ? "—" : `${etapa.taxaPassagem}%`}
          </b>
          seguem
        </span>
      )}
      <button
        type="button"
        aria-pressed={ativa}
        onClick={onClick}
        className={cn(
          "grid flex-[1_0_112px] gap-0.5 rounded-[10px] px-3.5 py-3 text-left transition-colors duration-150 ease-out",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acc",
          ativa ? "bg-accbg" : "hover:bg-surf2",
        )}
      >
        <span className="text-rotulo font-bold uppercase tracking-[0.06em] text-[var(--text-muted)]">{etapa.rotulo}</span>
        <b
          className={cn(
            "text-[26px] leading-[1.1] tracking-[-0.02em] tabular-nums",
            COR_NUMERO[etapa.status] ?? "text-[var(--text-strong)]",
          )}
        >
          {etapa.total.toLocaleString("pt-BR")}
        </b>
        <span aria-hidden="true" className="mt-2 h-1 overflow-hidden rounded-sm bg-surf2">
          <i
            className={cn(
              "block h-full origin-left rounded-sm transition-transform duration-300 ease-out motion-reduce:transition-none",
              perdido ? "bg-neg opacity-60" : "bg-accfill",
            )}
            style={{ transform: `scaleX(${etapa.proporcao})` }}
          />
        </span>
      </button>
    </>
  );
}
