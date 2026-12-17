"use client";

/**
 * Peças NOVAS da Conferência Auto Avaliar (Story 2.3a), conforme o mockup aprovado pelo Marcos
 * em 16/12/2026 (`navesa-mockups/conferencia-aa-evolucao.html`): selo da fonte, alertas,
 * grupos "Fora de oferta" e "No estoque e não anunciado" e a gaveta de histórico por placa.
 *
 * Tudo aqui é só leitura e só apresentação: as regras moram em
 * `@/lib/conferencia-auto-avaliar/anuncios` (puras, testadas).
 */

import { useState, type ReactNode } from "react";
import {
  AlertTriangle,
  CalendarDays,
  CameraOff,
  CheckCircle2,
  ChevronRight,
  CirclePause,
  CloudUpload,
  Copy,
  EyeOff,
  FileSpreadsheet,
  Gavel,
  History,
  Hourglass,
  Info,
  LayoutDashboard,
  ListChecks,
  MegaphoneOff,
  SpellCheck,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import type { AnuncioLido, MetaFonteAA, StatusDisponivelAA, VeiculoDisponivelAA } from "@/lib/auto-avaliar/anuncios/tipos";
import {
  ROTULO_SITUACAO_AA,
  type ItemDisponivelAA,
  type LinhaDisponivelAA,
  type LinhaPresencaAA,
  type VeiculoEstoqueAA,
  type VisaoDisponiveisAA,
  percentualDoMinimo,
  visualizacoesNaJanela,
  type ChaveAlertaAA,
  type ItemForaDeOferta,
  type ItemNaoAnunciado,
  type ItemVendidoAA,
  type PlacaAA,
  type TomAlertaAA,
  type VisaoAA,
} from "@/lib/conferencia-auto-avaliar/anuncios";
import { ANUNCIANTES_AUTO_AVALIAR } from "@/lib/auto-avaliar/anunciantes";
import type { ItemConferencia } from "@/lib/conferencia-auto-avaliar/classificar";
import type { ComposicaoAA } from "@/lib/conferencia-auto-avaliar/combinar-arquivos";
import { Gaveta } from "@/components/ui/Gaveta";
import { StatusChip, type TomStatus } from "@/components/ui/StatusChip";
import { cn, formatBRL, formatInt } from "@/lib/utils";
import { formatarDataBR } from "@/lib/utils/data-local";

// ─── Formatação ──────────────────────────────────────────────────────────────

const FMT_DATA_HORA = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

/** ISO → "16/12 14:00" no fuso de São Paulo. */
export function dataHoraCurta(iso: string | null): string {
  if (!iso) return "—";
  return FMT_DATA_HORA.format(new Date(iso)).replace(",", "");
}

export function reais(v: number | null): ReactNode {
  return v === null ? <span className="text-[var(--text-subtle)]">—</span> : formatBRL(v);
}

/** Rola até a seção e põe o foco nela (leitor de tela acompanha); sem animação se o sistema pedir. */
export function irPara(id: string) {
  const alvo = document.getElementById(id);
  if (!alvo) return;
  const reduzir = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  alvo.scrollIntoView({ behavior: reduzir ? "auto" : "smooth", block: "start" });
  alvo.focus({ preventScroll: true });
}

export const TOM_CHIP: Record<TomAlertaAA, TomStatus> = { neg: "erro", warn: "aviso", pos: "ok", info: "info" };

export function SelosAlerta({ alertas }: { alertas: ReadonlyArray<{ chave: string; texto: string; tom: TomAlertaAA }> }) {
  if (alertas.length === 0) return <span className="text-[var(--text-subtle)]">—</span>;
  return (
    <div className="flex gap-1">
      {alertas.map((a) => (
        <StatusChip key={a.chave} tom={TOM_CHIP[a.tom]}>
          {a.texto}
        </StatusChip>
      ))}
    </div>
  );
}

export function SituacaoChip({ anuncio }: { anuncio: AnuncioLido }) {
  return (
    <StatusChip tom={anuncio.situacao === "em_oferta" ? "ok" : "info"}>
      {ROTULO_SITUACAO_AA[anuncio.situacao] === "Desconhecida" ? anuncio.situacao_texto || "Desconhecida" : ROTULO_SITUACAO_AA[anuncio.situacao]}
    </StatusChip>
  );
}

// ─── Selo da fonte + avisos (CA10, CA12, CA30, CA31) ─────────────────────────

/** Mais de 1 ciclo do sync (2 h + margem de 20 min) entre as duas idades (CA31). */
const UM_CICLO_MS = 140 * 60_000;

function Faixa({ tom, titulo, children }: { tom: "warn" | "info" | "neg"; titulo: string; children?: ReactNode }) {
  return (
    <div
      role={tom === "neg" ? "alert" : undefined}
      className={cn(
        "flex items-start gap-3 rounded-controle border px-3.5 py-3 text-apoio",
        tom === "warn" && "border-[color-mix(in_srgb,var(--warn)_45%,transparent)] bg-warnbg",
        tom === "neg" && "border-[color-mix(in_srgb,var(--neg)_45%,transparent)] bg-negbg",
        tom === "info" && "border-[color-mix(in_srgb,var(--acc)_35%,transparent)] bg-accbg",
      )}
    >
      {tom === "info" ? (
        <Info className="mt-0.5 size-[18px] shrink-0 text-acc" aria-hidden="true" />
      ) : (
        <AlertTriangle className={cn("mt-0.5 size-[18px] shrink-0", tom === "warn" ? "text-warn" : "text-neg")} aria-hidden="true" />
      )}
      <div className="flex-1 text-[var(--text-body)]">
        <b className="mb-0.5 block text-[var(--text-strong)]">{titulo}</b>
        {children}
      </div>
    </div>
  );
}

const PONTO: Record<"ok" | "amarelo" | "neutro", string> = {
  ok: "bg-pos shadow-[0_0_0_3px_var(--posbg)]",
  amarelo: "bg-warn shadow-[0_0_0_3px_var(--warnbg)]",
  neutro: "bg-[var(--text-muted)] shadow-[0_0_0_3px_var(--line)]",
};

export function SeloFonteExportacoes({
  meta,
  estoqueDe,
  anunciantesSemMapa,
  composicao,
  avisosDisponiveis = [],
  mostrarMapeamento = true,
}: {
  meta: MetaFonteAA;
  estoqueDe: string | null;
  anunciantesSemMapa: string[];
  /** Que arquivos vieram (`combinar-arquivos.ts`). Listagem + Disponíveis é o par do dia a dia, não "parcial". */
  composicao: ComposicaoAA;
  avisosDisponiveis?: string[];
  /** `false` = o aviso de mapeamento vai para "Ver mais detalhes" (`AvisoMapeamentoAA`). */
  mostrarMapeamento?: boolean;
}) {
  const soDisponiveis = composicao === "so_disponiveis";
  const listagemDisponiveis = composicao === "listagem_disponiveis";
  const parcial = composicao === "parcial";
  const comDisponiveis = soDisponiveis || listagemDisponiveis || avisosDisponiveis.length > 0;
  const avisos = [...meta.avisos, ...avisosDisponiveis];
  const distantes =
    estoqueDe !== null && meta.gerado_em !== null && Math.abs(Date.parse(estoqueDe) - Date.parse(meta.gerado_em)) > UM_CICLO_MS;
  return (
    <div className="space-y-3">
      <div
        role="status"
        className="flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-controle border border-line bg-[var(--bg-surface)] px-3.5 py-2.5 text-apoio"
      >
        <span className={cn("size-[9px] shrink-0 rounded-full", PONTO[parcial ? "amarelo" : listagemDisponiveis || soDisponiveis ? "neutro" : "ok"])} aria-hidden="true" />
        <CloudUpload className="size-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
        {soDisponiveis ? (
          <span className="font-bold text-[var(--text-strong)]">
            Só os Veículos Disponíveis — suba a Listagem de Anúncios e os Resultados Gerenciais para ver os anúncios
          </span>
        ) : listagemDisponiveis ? (
          <span className="font-bold text-[var(--text-strong)]">
            Listagem de Anúncios + Veículos Disponíveis · {dataHoraCurta(meta.gerado_em)}
          </span>
        ) : parcial ? (
          <span className="font-bold text-[var(--text-strong)]">
            Conferência parcial — só {meta.falta === "resultados" ? "a Listagem de Anúncios" : "os Resultados Gerenciais"}
          </span>
        ) : (
          <span className="font-bold text-[var(--text-strong)]">
            Última atualização: {dataHoraCurta(meta.gerado_em)} (manual — Listagem + Resultados{comDisponiveis ? " + Disponíveis" : ""})
          </span>
        )}
        <span className="text-[var(--text-muted)]">só conferir, nada gravado</span>
        <span className="h-4 w-px bg-line2 max-sm:hidden" aria-hidden="true" />
        <span className="text-[var(--text-muted)]">
          Estoque NBS de {dataHoraCurta(estoqueDe)}
          {soDisponiveis ? "" : ` · Auto Avaliar de ${dataHoraCurta(meta.gerado_em)}`}
        </span>
      </div>

      {listagemDisponiveis && (
        <p className="text-rotulo text-[var(--text-muted)]">
          Visualizações, ofertas e maior oferta só aparecem com o Resultados Gerenciais (opcional).
        </p>
      )}

      {parcial && (
        <Faixa
          tom="warn"
          titulo={`Faltou o arquivo "${meta.falta === "resultados" ? "Resultados Gerenciais" : "Listagem de Anúncios"}".`}
        >
          {meta.falta === "resultados"
            ? 'Situação e preços estão completos. Visualizações, ofertas e maior oferta ficam vazios, e os alertas que dependem deles ("Sem visualização", "Oferta abaixo do Mínimo") não foram calculados — não quer dizer que está tudo bem.'
            : 'Visualizações, ofertas e preços estão completos. "Dias no Auto Avaliar", Fipe, Web e AAV ficam vazios, e o alerta "> 90 dias" não foi calculado — não quer dizer que está tudo bem.'}
        </Faixa>
      )}

      {distantes && (
        <Faixa tom="warn" titulo="O estoque do NBS e o arquivo do Auto Avaliar são de momentos diferentes.">
          A diferença passa de 1 ciclo do sync (2 h). Um carro pode ter vendido ou entrado depois de um dos dois — confira antes de agir.
        </Faixa>
      )}

      {anunciantesSemMapa.length > 0 && (
        <Faixa tom="warn" titulo="Anunciante sem Loja do NBS no mapeamento.">
          {anunciantesSemMapa.join(", ")}: o cruzamento por Loja dessas placas foi pulado (&quot;Fora de oferta e no estoque&quot;).
        </Faixa>
      )}

      {mostrarMapeamento && <AvisoMapeamentoAA />}

      {avisos.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-rotulo text-[var(--text-muted)]">
          {avisos.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Anunciantes cujo mapeamento → Loja do NBS ainda não foi confirmado. */
export function AvisoMapeamentoAA() {
  const aConfirmar = ANUNCIANTES_AUTO_AVALIAR.filter((a) => !a.confirmado);
  if (aConfirmar.length === 0) return null;
  return (
    <p className="text-rotulo text-[var(--text-muted)]">
      Mapeamento Anunciante → Loja a confirmar:{" "}
      {aConfirmar.map((a) => `${a.anunciante} → Loja ${a.cod_empresas.join("/")}`).join(" · ")}.
    </p>
  );
}

export function SeloFonteXls({ nome }: { nome: string }) {
  return (
    <div className="space-y-3">
      <div
        role="status"
        className="flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-controle border border-line bg-[var(--bg-surface)] px-3.5 py-2.5 text-apoio"
      >
        <span className={cn("size-[9px] shrink-0 rounded-full", PONTO.neutro)} aria-hidden="true" />
        <FileSpreadsheet className="size-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
        <span className="font-bold text-[var(--text-strong)]">{nome}</span>
        <span className="text-[var(--text-muted)]">conferência como hoje · nada gravado</span>
      </div>
      <Faixa tom="info" titulo="Este é o .xls antigo: tem só a situação Em oferta.">
        A conferência Vendido / Em estoque / Não encontrado funciona igual a sempre. Quem saiu da oferta, os preços e as
        visualizações não vêm nesse arquivo, então os grupos novos ficam vazios com o motivo escrito.
      </Faixa>
    </div>
  );
}

export function AvisoSoEmOferta() {
  return (
    <Faixa tom="info" titulo="Esta exportação tem só a situação Em oferta — quem saiu da oferta não aparece.">
      Para ver &quot;Fora de oferta&quot; e &quot;No estoque e não anunciado&quot;, exporte com Status = Todos.
    </Faixa>
  );
}

/** L5: tem outras situações, mas nenhuma Suspensa nem Vendida — o filtro do portal pode ter cortado as saídas. */
export function AvisoSemSaidas() {
  return (
    <Faixa tom="warn" titulo="Esta exportação não tem anúncios Suspensos nem Vendidos.">
      Se algum carro saiu da oferta no período, ele não vai aparecer em &quot;Fora de oferta&quot;. Confira se a exportação foi feita com Status = Todos.
    </Faixa>
  );
}

// ─── Alertas (chips que filtram) ─────────────────────────────────────────────

export type ChaveChip = ChaveAlertaAA | "fora_estoque" | "nao_anunciado";

type DefChip = { chave: ChaveChip; texto: string; sub?: string; tom: TomAlertaAA; icone: ReactNode; grupo?: string };

const ICONE = "size-4 shrink-0";

export const CHIPS_AA: readonly DefChip[] = [
  { chave: "fora_estoque", texto: "Fora de oferta e no estoque", sub: "republicar?", tom: "neg", icone: <CirclePause className={ICONE} aria-hidden="true" />, grupo: "grupo-fora-de-oferta" },
  { chave: "nao_anunciado", texto: "No estoque e não anunciado", sub: "Loja Aeroporto", tom: "neg", icone: <CameraOff className={ICONE} aria-hidden="true" />, grupo: "grupo-nao-anunciado" },
  { chave: "sem_compre_por", texto: "Anúncio sem Compre por", tom: "neg", icone: <Tag className={ICONE} aria-hidden="true" /> },
  { chave: "minimo_acima", texto: "Mínimo acima do Compre por", tom: "neg", icone: <AlertTriangle className={ICONE} aria-hidden="true" /> },
  { chave: "oferta_abaixo", texto: "Oferta abaixo do Mínimo", tom: "warn", icone: <Gavel className={ICONE} aria-hidden="true" /> },
  { chave: "sem_visualizacao", texto: "Sem visualização em 7 dias", tom: "warn", icone: <EyeOff className={ICONE} aria-hidden="true" /> },
  { chave: "mais_90_dias", texto: "> 90 dias no Auto Avaliar", tom: "warn", icone: <CalendarDays className={ICONE} aria-hidden="true" /> },
  { chave: "aguardando_aprovacao", texto: "Aguardando aprovação", tom: "info", icone: <Hourglass className={ICONE} aria-hidden="true" />, grupo: "grupo-fora-de-oferta" },
  { chave: "oferta_atingiu", texto: "Oferta atingiu o Mínimo", tom: "pos", icone: <CheckCircle2 className={ICONE} aria-hidden="true" /> },
];

const COR_CONTADOR: Record<TomAlertaAA, string> = {
  neg: "bg-negbg text-neg",
  warn: "bg-warnbg text-warn",
  pos: "bg-posbg text-pos",
  info: "bg-accbg text-acc",
};
const COR_ICONE: Record<TomAlertaAA, string> = { neg: "text-neg", warn: "text-warn", pos: "text-pos", info: "text-acc" };

export function AlertasAA({
  contagem,
  desligados,
  ativo,
  onFiltrar,
}: {
  contagem: Record<ChaveChip, number>;
  /** Chips que dependem de um arquivo que faltou (CA10): mostram "—", desabilitados. */
  desligados: ReadonlySet<ChaveChip>;
  ativo: ChaveChip | null;
  onFiltrar: (c: ChaveChip) => void;
}) {
  return (
    <section aria-labelledby="titulo-alertas-aa">
      <div className="mb-2.5 flex flex-wrap items-baseline gap-2.5">
        <h3 id="titulo-alertas-aa" className="text-[14px] font-bold text-[var(--text-strong)]">
          Alertas do Auto Avaliar
        </h3>
        <span className="text-rotulo text-[var(--text-muted)]">vermelho = agir hoje · amarelo = olhar · clique para filtrar</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {CHIPS_AA.map((d) => {
          const off = desligados.has(d.chave);
          const n = contagem[d.chave];
          return (
            <button
              key={d.chave}
              type="button"
              disabled={off}
              title={off ? "Depende do arquivo que faltou" : undefined}
              aria-pressed={d.grupo ? undefined : ativo === d.chave}
              onClick={() => {
                if (d.grupo) irPara(d.grupo);
                else onFiltrar(d.chave);
              }}
              className={cn(
                "inline-flex min-h-9 items-center gap-2 rounded-full border border-line2 bg-[var(--bg-surface)] py-0 pl-2.5 pr-3 text-[13px] font-semibold text-[var(--text-strong)] transition-colors hover:bg-surf2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acc max-sm:min-h-10",
                (off || n === 0) && "opacity-55",
                ativo === d.chave && "bg-surf2 outline-2 outline-offset-2 outline-acc",
              )}
            >
              <span className={COR_ICONE[d.tom]}>{d.icone}</span>
              {d.texto}
              {d.sub && <span className="font-medium text-[var(--text-muted)]">· {d.sub}</span>}
              <span className={cn("min-w-6 rounded-full px-[7px] text-center text-xs font-extrabold leading-5", COR_CONTADOR[d.tom])}>
                {off ? "—" : formatInt(n)}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

// ─── Visão geral por placa: está no sistema? ─────────────────────────────────

/** `linha` = a Situação do anúncio, ou `disp:<status>` para "Disponível (sem anúncio)". */
export type CelulaPresenca = { linha: string; noSistema: boolean };

const ROTULO_STATUS_DISPONIVEL: Record<StatusDisponivelAA, string> = {
  ativo: "Ativo",
  pendente: "Pendente",
  desconhecido: "Status desconhecido",
};

function rotuloDisponivel(l: LinhaDisponivelAA): string {
  if (l.status !== "desconhecido") return ROTULO_STATUS_DISPONIVEL[l.status];
  const textos = [...new Set([...l.sim, ...l.nao].map((i) => i.disponivel.status_texto).filter(Boolean))];
  return textos.length > 0 ? textos.join(" / ") : ROTULO_STATUS_DISPONIVEL.desconhecido;
}

function modeloDisponivel(d: VeiculoDisponivelAA): string {
  return [d.marca, d.modelo, d.versao, d.ano].filter(Boolean).join(" ") || "—";
}

function subDisponivel(d: VeiculoDisponivelAA): string {
  return `Disponível (sem anúncio) · ${d.status_texto || "—"} · cadastrado em ${formatarDataBR(d.data_cadastro)} · ${d.loja}`;
}

function rotuloSituacao(l: LinhaPresencaAA): string {
  if (l.situacao !== "desconhecida") return ROTULO_SITUACAO_AA[l.situacao];
  const textos = [...new Set([...l.sim, ...l.nao].map((i) => i.placa.atual.situacao_texto).filter(Boolean))];
  return textos.length > 0 ? textos.join(" / ") : ROTULO_SITUACAO_AA.desconhecida;
}

function CelulaContagem({
  n,
  tom,
  ativa,
  rotulo,
  onClick,
}: {
  n: number;
  tom: "pos" | "neg";
  ativa: boolean;
  rotulo: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={n === 0}
      aria-pressed={ativa}
      aria-label={`${rotulo}: ${n} placas`}
      className={cn(
        "inline-flex min-h-9 min-w-14 items-center justify-center rounded-lg border px-3 text-[15px] font-extrabold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acc disabled:cursor-default disabled:border-transparent disabled:bg-transparent disabled:text-[var(--text-subtle)] max-sm:min-h-10",
        tom === "pos"
          ? "border-[color-mix(in_srgb,var(--pos)_35%,transparent)] bg-posbg text-pos hover:brightness-95"
          : "border-[color-mix(in_srgb,var(--neg)_35%,transparent)] bg-negbg text-neg hover:brightness-95",
        ativa && "outline-2 outline-offset-2 outline-acc",
      )}
    >
      {formatInt(n)}
    </button>
  );
}

export function QuadroPresencaAA({
  linhas,
  disponiveis = null,
  ativa,
  onSelecionar,
  onHistorico,
  temHistorico = () => true,
}: {
  /** Linhas dos anúncios. Vazio quando só o arquivo de Disponíveis veio. */
  linhas: LinhaPresencaAA[];
  /** Linhas "Disponível (sem anúncio)", Ativo × Pendente. `null` sem o arquivo. */
  disponiveis?: LinhaDisponivelAA[] | null;
  ativa: CelulaPresenca | null;
  onSelecionar: (c: CelulaPresenca | null) => void;
  onHistorico: (placa: string) => void;
  /** A placa tem anúncio no arquivo (só então o botão de histórico aparece). */
  temHistorico?: (placa: string) => boolean;
}) {
  const disp = disponiveis ?? [];
  const totSim = linhas.reduce((s, l) => s + l.sim.length, 0) + disp.reduce((s, l) => s + l.sim.length, 0);
  const totNao = linhas.reduce((s, l) => s + l.nao.length, 0) + disp.reduce((s, l) => s + l.nao.length, 0);
  const linhaAtiva = ativa ? linhas.find((l) => l.situacao === ativa.linha) ?? null : null;
  const itens = linhaAtiva && ativa ? (ativa.noSistema ? linhaAtiva.sim : linhaAtiva.nao) : [];
  const dispAtiva = ativa ? disp.find((l) => `disp:${l.status}` === ativa.linha) ?? null : null;
  const itensDisp = dispAtiva && ativa ? (ativa.noSistema ? dispAtiva.sim : dispAtiva.nao) : [];
  const alternar = (c: CelulaPresenca) =>
    onSelecionar(ativa && ativa.linha === c.linha && ativa.noSistema === c.noSistema ? null : c);
  const dispSim = disp.reduce((s, l) => s + l.sim.length, 0);
  const dispNao = disp.reduce((s, l) => s + l.nao.length, 0);

  return (
    <section
      id="quadro-presenca-aa"
      tabIndex={-1}
      aria-labelledby="titulo-presenca-aa"
      className="scroll-mt-4 rounded-superficie border border-line bg-[var(--bg-surface)] p-3.5 outline-none"
    >
      <div className="flex flex-wrap items-baseline gap-2.5">
        <h3 id="titulo-presenca-aa" className="flex items-center gap-2 text-[14px] font-bold text-[var(--text-strong)]">
          <ListChecks className="size-4" aria-hidden="true" /> Visão geral por placa — está no sistema?
        </h3>
        <span className="text-rotulo text-[var(--text-muted)]">
          {linhas.length > 0 ? "anúncio mais recente de cada placa" : "Veículos Disponíveis do portal"} × estoque do NBS (qualquer Loja e Pátio) · clique no número para ver as placas
        </span>
      </div>

      <div className="mt-2.5 overflow-x-auto">
        <table className="w-full min-w-[420px] border-collapse text-[13px]">
          <thead>
            <tr className="border-b border-line text-left text-[11px] font-bold uppercase tracking-[0.04em] text-[var(--text-muted)]">
              <th scope="col" className="py-2 pr-3 font-bold">Situação no Auto Avaliar</th>
              <th scope="col" className="px-3 py-2 text-center font-bold">No sistema</th>
              <th scope="col" className="px-3 py-2 text-center font-bold">Não está no sistema</th>
              <th scope="col" className="py-2 pl-3 text-right font-bold">Placas</th>
            </tr>
          </thead>
          <tbody>
            {linhas.map((l) => {
              const rotulo = rotuloSituacao(l);
              return (
                <tr key={l.situacao} className="border-b border-line last:border-0">
                  <th scope="row" className="py-1.5 pr-3 text-left font-semibold text-[var(--text-strong)]">{rotulo}</th>
                  <td className="px-3 py-1.5 text-center">
                    <CelulaContagem
                      n={l.sim.length}
                      tom="pos"
                      rotulo={`${rotulo}, no sistema`}
                      ativa={ativa?.linha === l.situacao && ativa.noSistema}
                      onClick={() => alternar({ linha: l.situacao, noSistema: true })}
                    />
                  </td>
                  <td className="px-3 py-1.5 text-center">
                    <CelulaContagem
                      n={l.nao.length}
                      tom="neg"
                      rotulo={`${rotulo}, não está no sistema`}
                      ativa={ativa?.linha === l.situacao && !ativa.noSistema}
                      onClick={() => alternar({ linha: l.situacao, noSistema: false })}
                    />
                  </td>
                  <td className="py-1.5 pl-3 text-right font-bold tabular-nums text-[var(--text-body)]">
                    {formatInt(l.sim.length + l.nao.length)}
                  </td>
                </tr>
              );
            })}
            {disponiveis && (
              <tr className="border-b border-line bg-surf2">
                <th scope="row" className="py-1.5 pr-3 text-left font-semibold text-[var(--text-strong)]">
                  Disponível (sem anúncio)
                </th>
                <td className="px-3 py-1.5 text-center font-bold tabular-nums text-[var(--text-body)]">{formatInt(dispSim)}</td>
                <td className="px-3 py-1.5 text-center font-bold tabular-nums text-[var(--text-body)]">{formatInt(dispNao)}</td>
                <td className="py-1.5 pl-3 text-right font-bold tabular-nums text-[var(--text-body)]">{formatInt(dispSim + dispNao)}</td>
              </tr>
            )}
            {disp.map((l) => {
              const rotulo = `Disponível · ${rotuloDisponivel(l)}`;
              const chave = `disp:${l.status}`;
              return (
                <tr key={chave} className="border-b border-line last:border-0">
                  <th scope="row" className="py-1.5 pl-4 pr-3 text-left font-medium text-[var(--text-body)]">
                    {rotuloDisponivel(l)}
                  </th>
                  <td className="px-3 py-1.5 text-center">
                    <CelulaContagem
                      n={l.sim.length}
                      tom="pos"
                      rotulo={`${rotulo}, no sistema`}
                      ativa={ativa?.linha === chave && ativa.noSistema}
                      onClick={() => alternar({ linha: chave, noSistema: true })}
                    />
                  </td>
                  <td className="px-3 py-1.5 text-center">
                    <CelulaContagem
                      n={l.nao.length}
                      tom="neg"
                      rotulo={`${rotulo}, não está no sistema`}
                      ativa={ativa?.linha === chave && !ativa.noSistema}
                      onClick={() => alternar({ linha: chave, noSistema: false })}
                    />
                  </td>
                  <td className="py-1.5 pl-3 text-right font-bold tabular-nums text-[var(--text-body)]">
                    {formatInt(l.sim.length + l.nao.length)}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-line2 font-extrabold tabular-nums text-[var(--text-strong)]">
              <th scope="row" className="py-2 pr-3 text-left">Total</th>
              <td className="px-3 py-2 text-center">{formatInt(totSim)}</td>
              <td className="px-3 py-2 text-center">{formatInt(totNao)}</td>
              <td className="py-2 pl-3 text-right">{formatInt(totSim + totNao)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="mt-2 text-rotulo text-[var(--text-muted)]">
        Não está no sistema = a placa não aparece no estoque atual do NBS; se não está no sistema, saiu (vendido). Para cada uma,
        mostramos se há venda registrada no NBS.
        {disponiveis &&
          " Disponível (sem anúncio) = cadastrado no portal sem anúncio no ar (placa que também tem anúncio fora de oferta conta só aqui); venda no NBS conta a partir da Data Cadastro."}
      </p>

      {linhaAtiva && ativa && (
        <div className="mt-3 rounded-controle border border-line">
          <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surf2 px-3 py-2 text-[12.5px]">
            <b className="text-[var(--text-strong)]">
              {rotuloSituacao(linhaAtiva)} · {ativa.noSistema ? "no sistema" : "não está no sistema"}
            </b>
            <span className="text-[var(--text-muted)]">{formatInt(itens.length)} placas</span>
            <span className="flex-1" />
            <button
              type="button"
              onClick={() => onSelecionar(null)}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-strong)]"
            >
              <X className="size-3.5" aria-hidden="true" /> Fechar
            </button>
          </div>
          <div className="px-3">
            {itens.map((i) => (
              <LinhaGrupo
                key={i.placa.placa_norm}
                placa={i.placa.placa_raw}
                modelo={modeloDaPlaca(i.placa)}
                sub={`${ROTULO_SITUACAO_AA[i.placa.atual.situacao] === "Desconhecida" ? i.placa.atual.situacao_texto || "Desconhecida" : ROTULO_SITUACAO_AA[i.placa.atual.situacao]} · último anúncio ${dataHoraCurta(i.placa.atual.inclusao)} · ${i.placa.atual.anunciante}`}
              >
                {i.veiculo ? (
                  <ChipNoSistema veiculo={i.veiculo} outroFormato={i.outro_formato} />
                ) : i.venda ? (
                  <StatusChip>
                    Venda no NBS {i.venda.data_venda ? `em ${formatarDataBR(i.venda.data_venda)}` : "(sem data)"}
                  </StatusChip>
                ) : (
                  <StatusChip tom="aviso">Não encontrado no sistema</StatusChip>
                )}
                <BotaoHistorico placa={i.placa.placa_norm} onAbrir={onHistorico} />
              </LinhaGrupo>
            ))}
          </div>
        </div>
      )}

      {dispAtiva && ativa && (
        <div className="mt-3 rounded-controle border border-line">
          <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surf2 px-3 py-2 text-[12.5px]">
            <b className="text-[var(--text-strong)]">
              Disponível (sem anúncio) · {rotuloDisponivel(dispAtiva)} · {ativa.noSistema ? "no sistema" : "não está no sistema"}
            </b>
            <span className="text-[var(--text-muted)]">{formatInt(itensDisp.length)} placas</span>
            <span className="flex-1" />
            <button
              type="button"
              onClick={() => onSelecionar(null)}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-strong)]"
            >
              <X className="size-3.5" aria-hidden="true" /> Fechar
            </button>
          </div>
          <div className="px-3">
            {itensDisp.map((i, k) => (
              <LinhaDisponivel key={`${i.disponivel.placa_norm}-${k}`} item={i} onHistorico={onHistorico} temHistorico={temHistorico} />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

function ChipNoSistema({ veiculo, outroFormato }: { veiculo: VeiculoEstoqueAA; outroFormato: boolean }) {
  return (
    <>
      <StatusChip tom="ok">
        No sistema · Loja {veiculo.cod_empresa}
        {veiculo.patio ? ` · ${veiculo.patio}` : ""}
      </StatusChip>
      {outroFormato && (
        <StatusChip tom="info">Mesma placa no formato antigo/Mercosul: {veiculo.placa_raw || veiculo.placa_norm}</StatusChip>
      )}
    </>
  );
}

/** Uma placa dos Disponíveis com o selo do cruzamento com o sistema. */
function LinhaDisponivel({
  item: i,
  onHistorico,
  temHistorico,
}: {
  item: ItemDisponivelAA;
  onHistorico: (placa: string) => void;
  temHistorico: (placa: string) => boolean;
}) {
  return (
    <LinhaGrupo placa={i.disponivel.placa_raw || "—"} modelo={modeloDisponivel(i.disponivel)} sub={subDisponivel(i.disponivel)}>
      {i.veiculo ? (
        <ChipNoSistema veiculo={i.veiculo} outroFormato={i.outro_formato} />
      ) : i.venda ? (
        <StatusChip tom="erro" className="whitespace-normal text-right">
          Vendido no NBS {i.venda.data_venda ? `em ${formatarDataBR(i.venda.data_venda)}` : "(sem data)"} — excluir do portal
        </StatusChip>
      ) : i.parecidas.length > 0 ? (
        <StatusChip tom="aviso">Placa parecida no estoque: {i.parecidas.map((v) => v.placa_raw || v.placa_norm).join(", ")}</StatusChip>
      ) : (
        <StatusChip tom="aviso">Não encontrado no sistema</StatusChip>
      )}
      {i.disponivel.placa_norm !== "" && temHistorico(i.disponivel.placa_norm) && (
        <BotaoHistorico placa={i.disponivel.placa_norm} onAbrir={onHistorico} />
      )}
    </LinhaGrupo>
  );
}

// ─── Painel do portal: Anúncios × Veículos Disponíveis (17/12/2026) ──────────

function NumeroPainel({ rotulo, valor, apoio, destaque }: { rotulo: string; valor: number | null; apoio: string; destaque?: boolean }) {
  return (
    <div className={cn("rounded-controle border p-3", destaque ? "border-line2 bg-surf2" : "border-line bg-[var(--bg-surface)]")}>
      <span className="block text-[11px] font-bold uppercase tracking-[0.04em] text-[var(--text-muted)]">{rotulo}</span>
      <b className="block text-[30px] font-extrabold leading-tight tabular-nums text-[var(--text-strong)]">
        {valor === null ? "—" : formatInt(valor)}
      </b>
      <span className="text-[11.5px] text-[var(--text-muted)]">{apoio}</span>
    </div>
  );
}

export function PainelPortalAA({
  d,
  onHistorico,
  temHistorico,
}: {
  d: VisaoDisponiveisAA;
  onHistorico: (placa: string) => void;
  temHistorico: (placa: string) => boolean;
}) {
  return (
    <section aria-labelledby="titulo-painel-portal" className="rounded-superficie border border-line bg-[var(--bg-surface)] p-3.5">
      <div className="flex flex-wrap items-baseline gap-2.5">
        <h3 id="titulo-painel-portal" className="flex items-center gap-2 text-[14px] font-bold text-[var(--text-strong)]">
          <LayoutDashboard className="size-4" aria-hidden="true" /> Painel do portal
        </h3>
        <span className="text-rotulo text-[var(--text-muted)]">os mesmos números do Dashboard do Auto Avaliar</span>
      </div>
      <div className="mt-2.5 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <NumeroPainel
          rotulo="Anúncios"
          valor={d.anuncios}
          apoio={d.anuncios === null ? "suba a Listagem e os Resultados" : "placas Em oferta no anúncio mais recente"}
        />
        <NumeroPainel
          rotulo="Veículos Disponíveis"
          valor={d.disponiveis}
          apoio={`cadastrados sem anúncio · ${formatInt(d.ativos)} Ativo · ${formatInt(d.pendentes)} Pendente`}
        />
        <NumeroPainel rotulo="Total no portal" valor={d.total_portal} apoio="Anúncios + Veículos Disponíveis" destaque />
      </div>
      {d.total_rodape !== null && d.total_rodape !== d.disponiveis && (
        <p className="mt-2 text-rotulo text-warn">
          O rodapé do arquivo diz {formatInt(d.total_rodape)} veículos; li {formatInt(d.disponiveis)} linhas.
        </p>
      )}
      {d.tambemNosAnuncios.length > 0 && (
        <p className="mt-2 text-rotulo text-[var(--text-muted)]">
          {formatInt(d.tambemNosAnuncios.length)} placa(s) dos Disponíveis também têm anúncio no arquivo (fora de oferta):{" "}
          {d.tambemNosAnuncios.join(", ")}.
        </p>
      )}

      {d.placasParecidas.length > 0 && (
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <div className="rounded-controle border border-[color-mix(in_srgb,var(--warn)_45%,transparent)]">
            <h3 className="flex items-center gap-2 border-b border-line bg-warnbg px-3 py-2 text-[13px] font-bold text-[var(--text-strong)]">
              <SpellCheck className="size-4 text-warn" aria-hidden="true" /> Placa parecida no estoque
              <span className="ml-auto rounded-full bg-[var(--bg-surface)] px-[7px] text-xs font-extrabold leading-5 text-warn">
                {formatInt(d.placasParecidas.length)}
              </span>
            </h3>
            <p className="px-3 pt-2 text-rotulo text-[var(--text-muted)]">
              Não está no sistema e não tem venda, mas o estoque tem uma placa a 1 caractere desta — provável erro de digitação no portal.
            </p>
            <div className="px-3">
              {d.placasParecidas.map((i, k) => (
                <LinhaDisponivel key={`${i.disponivel.placa_norm}-${k}`} item={i} onHistorico={onHistorico} temHistorico={temHistorico} />
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

// ─── Vendidos: o que tirar do portal, lado a lado (pedido do Marcos, 17/12/2026) ─────────

type EstadoCopia = "ocioso" | "copiado" | "erro";

/** Copia as placas (uma por linha). Sem `navigator.clipboard` (ou se ele falhar), tenta o `execCommand`. */
async function copiarTexto(texto: string): Promise<boolean> {
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(texto);
      return true;
    }
  } catch {
    // cai no caminho antigo abaixo
  }
  const area = document.createElement("textarea");
  area.value = texto;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

function BotaoCopiarPlacas({ placas, rotulo }: { placas: readonly string[]; rotulo: string }) {
  const [estado, setEstado] = useState<EstadoCopia>("ocioso");
  const copiar = async () => {
    const ok = await copiarTexto(placas.join("\n"));
    setEstado(ok ? "copiado" : "erro");
    window.setTimeout(() => setEstado("ocioso"), 2500);
  };
  return (
    <>
      <button
        type="button"
        onClick={() => void copiar()}
        disabled={placas.length === 0}
        aria-label={`Copiar ${placas.length} placas: ${rotulo}`}
        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line2 bg-[var(--bg-surface)] px-2 py-[3px] text-xs font-semibold text-acc hover:bg-surf2 disabled:opacity-50"
      >
        <Copy className="size-3.5" aria-hidden="true" />
        {estado === "copiado" ? "Copiado ✓" : estado === "erro" ? "Não copiou" : "Copiar placas"}
      </button>
      <span className="sr-only" aria-live="polite">
        {estado === "copiado"
          ? `${placas.length} placas copiadas`
          : estado === "erro"
            ? "Não consegui copiar. Selecione as placas na lista e copie à mão."
            : ""}
      </span>
    </>
  );
}

function ColunaVendidos({
  titulo,
  icone,
  placas,
  vazio,
  children,
}: {
  titulo: string;
  icone: ReactNode;
  placas: readonly string[];
  vazio: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 rounded-controle border border-[color-mix(in_srgb,var(--neg)_45%,transparent)]">
      <h3 className="flex flex-wrap items-center gap-2 border-b border-line bg-negbg px-3 py-2 text-[13px] font-bold text-[var(--text-strong)]">
        {icone}
        <span className="min-w-0 flex-1">{titulo}</span>
        <span className="rounded-full bg-[var(--bg-surface)] px-[7px] text-xs font-extrabold leading-5 text-neg">{formatInt(placas.length)}</span>
        <BotaoCopiarPlacas placas={placas} rotulo={titulo} />
      </h3>
      <div className="px-3">
        {placas.length === 0 ? <p className="py-3 text-rotulo text-[var(--text-muted)]">{vazio}</p> : children}
      </div>
    </div>
  );
}

/**
 * As duas listas de ação lado a lado (empilhadas em tela estreita): anunciados já vendidos (tirar
 * o anúncio do ar) × cadastrados sem anúncio já vendidos (excluir do portal). Os contadores são os
 * mesmos da quebra do card Vendidos.
 */
export function BlocoVendidosAA({
  anunciados,
  cadastrados,
  onHistorico,
  temHistorico,
}: {
  /** Placas Em oferta classificadas como Vendido na conferência. `null` = sem Listagem (só Disponíveis). */
  anunciados: ReadonlyArray<ItemConferencia> | null;
  cadastrados: ReadonlyArray<ItemDisponivelAA>;
  onHistorico: (placa: string) => void;
  temHistorico: (placa: string) => boolean;
}) {
  const placa = (raw: string, norm: string) => raw || norm;
  return (
    <section
      id="bloco-vendidos-aa"
      tabIndex={-1}
      aria-labelledby="titulo-bloco-vendidos-aa"
      className="scroll-mt-4 rounded-superficie border border-line bg-[var(--bg-surface)] p-3.5 outline-none"
    >
      <h2 id="titulo-bloco-vendidos-aa" className="flex items-center gap-2 text-[14px] font-bold text-[var(--text-strong)]">
        <Trash2 className="size-4" aria-hidden="true" /> Vendidos no NBS — o que tirar do portal
      </h2>
      <div className={cn("mt-2.5 grid gap-3", anunciados !== null && "lg:grid-cols-2")}>
        {anunciados !== null && (
          <ColunaVendidos
            titulo="Anunciados e já vendidos — tirar anúncio do ar"
            icone={<MegaphoneOff className="size-4 text-neg" aria-hidden="true" />}
            placas={anunciados.map((i) => placa(i.entrada.placa_raw, i.entrada.placa_norm))}
            vazio="Nenhuma placa Em oferta vendida no NBS."
          >
            {anunciados.map((i, k) => (
              <LinhaGrupo
                key={`${i.entrada.placa_norm}-${k}`}
                placa={placa(i.entrada.placa_raw, i.entrada.placa_norm)}
                modelo={[i.entrada.marca, i.entrada.modelo].filter(Boolean).join(" ") || "—"}
                sub={`Em oferta · ${i.entrada.loja || "—"}`}
              >
                <StatusChip tom="erro" className="whitespace-normal text-right">
                  Vendido no NBS {i.venda?.data_venda ? `em ${formatarDataBR(i.venda.data_venda)}` : "(sem data)"}
                </StatusChip>
                {temHistorico(i.entrada.placa_norm) && <BotaoHistorico placa={i.entrada.placa_norm} onAbrir={onHistorico} />}
              </LinhaGrupo>
            ))}
          </ColunaVendidos>
        )}
        <ColunaVendidos
          titulo="Cadastrados sem anúncio e já vendidos — excluir do portal"
          icone={<Trash2 className="size-4 text-neg" aria-hidden="true" />}
          placas={cadastrados.map((i) => placa(i.disponivel.placa_raw, i.disponivel.placa_norm))}
          vazio="Nenhum veículo cadastrado sem anúncio vendido no NBS."
        >
          {cadastrados.map((i, k) => (
            <LinhaDisponivel key={`${i.disponivel.placa_norm}-${k}`} item={i} onHistorico={onHistorico} temHistorico={temHistorico} />
          ))}
        </ColunaVendidos>
      </div>
    </section>
  );
}

// ─── Grupos abaixo da tabela ─────────────────────────────────────────────────

function BotaoHistorico({ placa, onAbrir }: { placa: string; onAbrir: (p: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onAbrir(placa)}
      aria-label={`Histórico de ${placa}`}
      className="inline-flex items-center gap-1 rounded-lg border border-line2 bg-[var(--bg-surface)] px-2 py-[3px] text-xs font-semibold text-acc hover:bg-surf2"
    >
      <History className="size-3.5" aria-hidden="true" />
    </button>
  );
}

function modeloDaPlaca(p: PlacaAA): string {
  const a = p.anuncios.find((x) => x.marca || x.modelo);
  return a ? [a.marca, a.modelo, a.versao, a.ano_fabricacao].filter(Boolean).join(" ") : p.atual.veiculo_descricao ?? "—";
}

function LinhaGrupo({ placa, modelo, sub, children }: { placa: string; modelo: string; sub: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-2.5 border-b border-line py-2 text-[12.5px] last:border-0">
      <span className="w-[76px] shrink-0 font-mono font-bold text-[var(--text-strong)]">{placa}</span>
      <span className="min-w-0 flex-1 truncate text-[var(--text-body)]">
        {modelo}
        <small className="block text-[11.5px] text-[var(--text-muted)]">{sub}</small>
      </span>
      <span className="flex min-w-0 max-w-[70%] flex-wrap items-center justify-end gap-1.5">{children}</span>
    </div>
  );
}

function SeloForaDeOferta({ item }: { item: ItemForaDeOferta }) {
  switch (item.estado) {
    case "republicar":
      return <StatusChip tom="erro">No estoque — republicar?</StatusChip>;
    case "estoque_outra_loja":
      return <StatusChip tom="aviso">No estoque da Loja {item.veiculo?.cod_empresa} — fora do mapa do anunciante</StatusChip>;
    case "sem_mapa":
      return <StatusChip tom="aviso">No estoque — anunciante sem Loja mapeada</StatusChip>;
    case "preparacao":
      return <StatusChip>Em Preparação no NBS</StatusChip>;
    case "vendido_nbs":
      return <StatusChip>Venda no NBS em {formatarDataBR(item.venda?.data_venda).slice(0, 5)}</StatusChip>;
    case "fora_do_estoque":
      return <StatusChip>Fora do estoque do NBS</StatusChip>;
  }
}

function Recolhivel({ titulo, children }: { titulo: ReactNode; children: ReactNode }) {
  return (
    <details className="group mt-1">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 py-1.5 text-[12.5px] text-[var(--text-muted)] [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 transition-transform duration-150 group-open:rotate-90 motion-reduce:transition-none" aria-hidden="true" />
        {titulo}
      </summary>
      <div className="border-t border-line">{children}</div>
    </details>
  );
}

export function GruposAA({
  visao,
  motivoVazio,
  onHistorico,
}: {
  /** `null` quando a fonte é o `.xls` antigo. */
  visao: VisaoAA | null;
  /** Por que os grupos estão vazios (CA12), quando estão por limitação do arquivo. */
  motivoVazio: { fora: string; naoAnunciado: string } | null;
  onHistorico: (placa: string) => void;
}) {
  const aguardando = visao ? visao.placas.filter((p) => p.atual.situacao === "pendente" || p.atual.situacao === "esperando_aprovacao") : [];
  return (
    <div className="grid gap-3.5 md:grid-cols-2">
      <section id="grupo-fora-de-oferta" tabIndex={-1} className="scroll-mt-4 rounded-superficie outline-none border border-line bg-[var(--bg-surface)] p-3.5">
        <h3 className="flex items-center gap-2 text-[14px] font-bold text-[var(--text-strong)]">
          <CirclePause className="size-4" aria-hidden="true" /> Fora de oferta
        </h3>
        <p className="mt-0.5 text-rotulo text-[var(--text-muted)]">
          Último anúncio Suspenso ou Inativo há mais de 2 dias úteis (carência). Ordenado por tempo fora.
        </p>
        {motivoVazio || !visao ? (
          <p className="mt-2.5 text-[12.5px] text-[var(--text-muted)]">{motivoVazio?.fora}</p>
        ) : (
          <>
            <div className="mt-2.5 border-t border-line">
              {visao.fora.length === 0 && <p className="py-2 text-[12.5px] text-[var(--text-muted)]">Nenhuma placa fora de oferta.</p>}
              {visao.fora.map((f) => (
                <LinhaGrupo
                  key={f.placa.placa_norm}
                  placa={f.placa.placa_raw}
                  modelo={modeloDaPlaca(f.placa)}
                  sub={`${ROTULO_SITUACAO_AA[f.placa.atual.situacao]} desde ${dataHoraCurta(f.saida.desde)} · ${f.saida.dias_uteis ?? "—"} dias úteis`}
                >
                  <SeloForaDeOferta item={f} />
                  <BotaoHistorico placa={f.placa.placa_norm} onAbrir={onHistorico} />
                </LinhaGrupo>
              ))}
            </div>
            {visao.carencia.length > 0 && (
              <Recolhivel titulo={`${visao.carencia.length} suspensos há até 2 dias úteis — aguardando republicação (sem alerta)`}>
                {visao.carencia.map((f) => (
                  <LinhaGrupo
                    key={f.placa.placa_norm}
                    placa={f.placa.placa_raw}
                    modelo={modeloDaPlaca(f.placa)}
                    sub={`${ROTULO_SITUACAO_AA[f.placa.atual.situacao]} desde ${dataHoraCurta(f.saida.desde)}`}
                  >
                    <StatusChip>Suspenso — aguardando republicação</StatusChip>
                  </LinhaGrupo>
                ))}
              </Recolhivel>
            )}
          </>
        )}
        {visao && visao.vendidosAA.length > 0 && <VendidosNoAA itens={visao.vendidosAA} onHistorico={onHistorico} />}
        {aguardando.length > 0 && (
          <Recolhivel titulo={`${aguardando.length} aguardando aprovação no Auto Avaliar`}>
            {aguardando.map((p) => (
              <LinhaGrupo key={p.placa_norm} placa={p.placa_raw} modelo={modeloDaPlaca(p)} sub={ROTULO_SITUACAO_AA[p.atual.situacao]}>
                <SelosAlerta alertas={(visao?.alertasPorPlaca.get(p.placa_norm) ?? []).filter((a) => a.chave === "aguardando_aprovacao")} />
              </LinhaGrupo>
            ))}
          </Recolhivel>
        )}
      </section>

      <section id="grupo-nao-anunciado" tabIndex={-1} className="scroll-mt-4 rounded-superficie outline-none border border-line bg-[var(--bg-surface)] p-3.5">
        <h3 className="flex items-center gap-2 text-[14px] font-bold text-[var(--text-strong)]">
          <CameraOff className="size-4" aria-hidden="true" /> No estoque e não anunciado
        </h3>
        <p className="mt-0.5 text-rotulo text-[var(--text-muted)]">
          Loja Aeroporto, fora de Preparação, sem nenhum anúncio nos últimos 30 dias. Todo seminovo dessa loja deveria estar no ar.
        </p>
        {motivoVazio || !visao ? (
          <p className="mt-2.5 text-[12.5px] text-[var(--text-muted)]">{motivoVazio?.naoAnunciado}</p>
        ) : (
          <NaoAnunciados itens={visao.naoAnunciados} />
        )}
      </section>
    </div>
  );
}

function VendidosNoAA({ itens, onHistorico }: { itens: ItemVendidoAA[]; onHistorico: (p: string) => void }) {
  return (
    <Recolhivel titulo={`${itens.length} vendidos no Auto Avaliar`}>
      {itens.map((v) => (
        <LinhaGrupo key={v.placa.placa_norm} placa={v.placa.placa_raw} modelo={modeloDaPlaca(v.placa)} sub="Vendido no Auto Avaliar">
          {v.venda ? (
            <StatusChip tom="ok">Venda registrada no NBS em {formatarDataBR(v.venda.data_venda).slice(0, 5)}</StatusChip>
          ) : (
            <StatusChip tom={v.atrasado ? "aviso" : "neutro"}>Vendido no Auto Avaliar, sem venda no NBS ainda</StatusChip>
          )}
          <BotaoHistorico placa={v.placa.placa_norm} onAbrir={onHistorico} />
        </LinhaGrupo>
      ))}
    </Recolhivel>
  );
}

function NaoAnunciados({ itens }: { itens: ItemNaoAnunciado[] }) {
  return (
    <div className="mt-2.5 border-t border-line">
      {itens.length === 0 && <p className="py-2 text-[12.5px] text-[var(--text-muted)]">Todo o estoque da Loja Aeroporto tem anúncio.</p>}
      {itens.map((n) => (
        <LinhaGrupo
          key={n.veiculo.placa_norm}
          placa={n.veiculo.placa_raw || n.veiculo.placa_norm}
          modelo={[n.veiculo.marca, n.veiculo.modelo, n.veiculo.ano_modelo].filter(Boolean).join(" ") || "—"}
          sub={n.dias_desde_entrada === null ? "data de entrada desconhecida" : `${n.dias_desde_entrada} dias desde a entrada no estoque`}
        >
          {n.cadastrado_no_portal ? (
            // Está nos Veículos Disponíveis: já cadastrado no portal, só sem anúncio no ar.
            <StatusChip tom="info">
              Cadastrado no Auto Avaliar sem anúncio · {n.cadastrado_no_portal.status_texto || "—"}
            </StatusChip>
          ) : (
            <StatusChip tom="aviso">
              <CameraOff aria-hidden="true" /> Sem foto? Confira antes de publicar.
            </StatusChip>
          )}
        </LinhaGrupo>
      ))}
    </div>
  );
}

// ─── Gaveta: histórico de preço por placa (CA33–CA35) ────────────────────────

function variacao(de: number | null, para: number | null): string {
  if (de === null || para === null || de === 0) return "";
  const p = ((para - de) / de) * 100;
  return ` (${p > 0 ? "+" : ""}${p.toFixed(1).replace(".", ",")}%)`;
}

/** Degraus do Compre por e do Mínimo ao longo dos anúncios (mais antigo à esquerda). */
function GraficoPreco({ anuncios }: { anuncios: AnuncioLido[] }) {
  const pts = [...anuncios].reverse();
  const valores = pts.flatMap((a) => [a.compre_por, a.minimo]).filter((v): v is number => v !== null);
  if (valores.length === 0 || pts.length < 2) return null;
  const lo = Math.min(...valores) * 0.97;
  const hi = Math.max(...valores) * 1.02;
  const W = 460;
  const H = 110;
  const px = (i: number) => 8 + (i * (W - 16)) / Math.max(pts.length - 1, 1);
  const py = (v: number) => H - 10 - ((v - lo) / (hi - lo || 1)) * (H - 24);
  const degraus = (k: "compre_por" | "minimo") => {
    let d = "";
    pts.forEach((a, i) => {
      const v = a[k];
      if (v === null) return;
      d += d ? ` H${px(i)} V${py(v)}` : `M${px(i)} ${py(v)}`;
    });
    return d;
  };
  return (
    <div className="rounded-controle border border-line p-2.5">
      <div className="mb-1 flex gap-3.5 text-[11.5px] text-[var(--text-muted)]">
        <span className="inline-flex items-center gap-1.5"><i className="inline-block h-[3px] w-3.5 rounded bg-acc" />Compre por</span>
        <span className="inline-flex items-center gap-1.5"><i className="inline-block h-[3px] w-3.5 rounded bg-warn" />Mínimo</span>
        <span className="ml-auto">30 dias</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="img" aria-label="Evolução do Compre por e do Mínimo nos últimos 30 dias">
        <path d={degraus("compre_por")} fill="none" stroke="var(--acc)" strokeWidth={2.5} />
        <path d={degraus("minimo")} fill="none" stroke="var(--warn)" strokeWidth={2.5} strokeDasharray="5 4" />
      </svg>
    </div>
  );
}

function Kp({ rotulo, valor, pequeno }: { rotulo: string; valor: ReactNode; pequeno?: boolean }) {
  return (
    <div className="rounded-controle border border-line bg-surf2 p-2.5">
      <span className="block text-[10.5px] font-bold uppercase tracking-[0.04em] text-[var(--text-muted)]">{rotulo}</span>
      <b className={cn("font-extrabold tabular-nums text-[var(--text-strong)]", pequeno ? "text-[15px]" : "text-[18px]")}>{valor}</b>
    </div>
  );
}

export function GavetaHistoricoAA({
  placa,
  onFechar,
  agora,
  statusConferencia,
}: {
  placa: PlacaAA | null;
  onFechar: () => void;
  agora: Date;
  /** Rótulo da conferência antiga (Vendido / Em estoque / Não encontrado), se a placa está em oferta. */
  statusConferencia: string | null;
}) {
  const mudancas = new Map(placa?.transicoes.map((t) => [t.para_numero, t]) ?? []);
  const vis30 = placa ? visualizacoesNaJanela(placa, agora, 30) : null;
  return (
    <Gaveta
      aberta={placa !== null}
      onFechar={onFechar}
      chaveConteudo={placa?.placa_norm ?? "vazio"}
      titulo={<span className="font-mono">{placa?.placa_raw ?? ""}</span>}
      contexto={placa ? `${modeloDaPlaca(placa)} · ${placa.atual.anunciante}` : undefined}
    >
      {placa && (
        <>
          <div className="flex flex-wrap gap-1.5">
            <SituacaoChip anuncio={placa.atual} />
            {statusConferencia && <StatusChip>{statusConferencia}</StatusChip>}
          </div>
          <div className="grid grid-cols-3 gap-2">
            <Kp rotulo="Republicações" valor={formatInt(placa.republicacoes)} />
            <Kp rotulo="Mudanças de preço" valor={formatInt(placa.transicoes.length)} />
            <Kp rotulo="Visualizações (30d)" valor={vis30 === null ? "—" : formatInt(vis30)} />
            <Kp rotulo="Compre por" valor={reais(placa.atual.compre_por)} pequeno />
            <Kp rotulo="Mínimo" valor={reais(placa.atual.minimo)} pequeno />
            <Kp rotulo="FIPE" valor={reais(placa.atual.fipe)} pequeno />
          </div>
          <GraficoPreco anuncios={placa.anuncios} />
          <h3 className="mt-1 text-[13px] font-bold text-[var(--text-strong)]">Anúncios (mais recente primeiro)</h3>
          <ol className="relative">
            {placa.anuncios.map((a, i) => {
              const t = mudancas.get(a.numero);
              const pct = percentualDoMinimo(a.maior_oferta, a.minimo);
              return (
                <li key={a.numero} className="relative pb-3.5 pl-5 before:absolute before:bottom-0 before:left-[5px] before:top-4 before:w-0.5 before:bg-line last:before:hidden">
                  <span
                    className={cn(
                      "absolute left-0 top-[5px] size-3 rounded-full border-2 border-line2 bg-[var(--bg-surface)]",
                      i === 0 && "border-pos bg-pos",
                      t && i !== 0 && "border-warn bg-warnbg",
                    )}
                    aria-hidden="true"
                  />
                  <div className="flex items-center gap-2 text-[12.5px] font-bold text-[var(--text-strong)]">
                    <span className="font-mono">nº {a.numero}</span>
                    <StatusChip tom={i === 0 && a.situacao === "em_oferta" ? "ok" : "neutro"}>{ROTULO_SITUACAO_AA[a.situacao]}</StatusChip>
                    <span className="flex-1" />
                    <span className="font-medium text-[var(--text-muted)]">{dataHoraCurta(a.inclusao)}</span>
                  </div>
                  <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                    Mín. {a.minimo === null ? "vazio" : formatBRL(a.minimo)} · Compre por {a.compre_por === null ? "vazio" : formatBRL(a.compre_por)} ·{" "}
                    {a.visualizacoes ?? "—"} visualizações · {a.qtd_ofertas ?? "—"} {a.qtd_ofertas === 1 ? "oferta" : "ofertas"}
                    {a.maior_oferta !== null && ` (maior ${formatBRL(a.maior_oferta)}${pct !== null ? `, ${pct}% do Mínimo` : ""})`} · validade{" "}
                    {dataHoraCurta(a.validade)}
                  </p>
                  <p className="text-[11.5px] text-[var(--text-subtle)]">
                    Web {a.web === null ? "—" : formatBRL(a.web)} · AAV {a.aav === null ? "—" : formatBRL(a.aav)} · Compra (portal){" "}
                    {a.compra === null ? "—" : formatBRL(a.compra)} · {a.lojas_que_visualizaram ?? "—"} lojas visualizaram
                  </p>
                  {t && (
                    <div className="mt-1.5 rounded-lg border border-[color-mix(in_srgb,var(--warn)_40%,transparent)] bg-warnbg px-2.5 py-1.5 text-xs">
                      {t.compre_por && (
                        <span className="block">
                          Compre por{" "}
                          <b className="text-warn">
                            {t.compre_por.de === null ? "vazio" : formatBRL(t.compre_por.de)} → {t.compre_por.para === null ? "vazio" : formatBRL(t.compre_por.para)}
                          </b>
                          {variacao(t.compre_por.de, t.compre_por.para)}
                        </span>
                      )}
                      {t.minimo && (
                        <span className="block">
                          Mínimo{" "}
                          <b className="text-warn">
                            {t.minimo.de === null ? "vazio" : formatBRL(t.minimo.de)} → {t.minimo.para === null ? "vazio" : formatBRL(t.minimo.para)}
                          </b>
                          {variacao(t.minimo.de, t.minimo.para)}
                        </span>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
          <p className="text-[11.5px] text-[var(--text-muted)]">
            &quot;Compra (portal)&quot; é só informativa: nenhuma regra usa esse valor até a verificação com o custo.
          </p>
          <p className="border-t border-line pt-3 text-[11.5px] text-[var(--text-muted)]">
            Histórico dos últimos 30 dias (exportação do portal). Se a coleta passar a acumular, este aviso some e o histórico vai além.
          </p>
        </>
      )}
    </Gaveta>
  );
}
