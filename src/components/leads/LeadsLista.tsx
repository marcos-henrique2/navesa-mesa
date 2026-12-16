"use client";

/**
 * Lista central de Leads (CRM).
 *
 * Cada lead é um contato único com N carros de interesse. Funil no topo (clicar numa etapa
 * filtra a lista), filtros por status (chips com indicador deslizante), busca livre
 * (nome/email/telefone) e "tem WhatsApp". Status do relacionamento editável inline (patch
 * otimista). Ordena por mais recente ou por nº de interesses.
 *
 * 3 estados de carga: carregando (esqueleto), erro (persistente, com "Tentar de novo"; nunca
 * vira lista vazia) e vazio. Linhas da tabela nunca animam.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type SelectHTMLAttributes } from "react";
import Link from "next/link";
import { ChevronDown, Filter, FilterX, Search, Users } from "lucide-react";
import {
  listLeads,
  updateLead,
  STATUS_RELACIONAMENTO_LABEL,
  STATUS_RELACIONAMENTO_VALUES,
  type LeadComInteresses,
  type LeadPatch,
  type StatusRelacionamento,
} from "@/lib/leads/leads";
import { alternarFiltroEtapa, montarFunilLeads, ROTULO_FUNIL } from "@/lib/leads/funil";
import { cn } from "@/lib/utils";
import { estadoDaLista, mensagemDeErro } from "@/lib/ui/estado-lista";
import { usePrimeiraVisita } from "@/lib/hooks/useNumeroRolando";
import { Botao, botaoClasses } from "@/components/ui/Botao";
import { FiltroRapido, type OpcaoFiltroRapido } from "@/components/ui/FiltroRapido";
import { Tabela, Td, Th } from "@/components/ui/Tabela";
import { showErrorToast, showSuccessToast } from "@/components/ui/Toast";
import { FunilLeads } from "./FunilLeads";

type StatusFiltro = StatusRelacionamento | "todos";
type Ordenacao = "recente" | "interesses";

const STATUS_FILTROS: ReadonlyArray<OpcaoFiltroRapido<StatusFiltro>> = [
  { valor: "todos", label: "Todos" },
  ...STATUS_RELACIONAMENTO_VALUES.map((v) => ({ valor: v, label: ROTULO_FUNIL[v] })),
];

/** Entrada da tela só na 1ª visita da sessão: funil (0 ms) e o resto (120 ms), ≤ 340 ms. */
const ENTRADA = "transition-[opacity,translate] duration-[220ms] ease-out motion-reduce:transition-none";

export function LeadsLista() {
  const [leads, setLeads] = useState<LeadComInteresses[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const vivo = useRef(true);
  const primeiraVisita = usePrimeiraVisita("leads");

  const [statusFiltro, setStatusFiltro] = useState<StatusFiltro>("todos");
  const [busca, setBusca] = useState("");
  const [soComWhatsapp, setSoComWhatsapp] = useState(false);
  const [ordenacao, setOrdenacao] = useState<Ordenacao>("recente");

  // A carga é assíncrona: o estado só muda no retorno, e nunca depois de desmontar (`vivo`).
  const carregar = useCallback(() => {
    listLeads().then(
      (lista) => {
        if (!vivo.current) return;
        setLeads(lista);
        setErro(null);
        setCarregando(false);
      },
      (e: unknown) => {
        if (!vivo.current) return;
        setErro(mensagemDeErro(e));
        setCarregando(false);
      },
    );
  }, []);

  useEffect(() => {
    vivo.current = true;
    carregar();
    return () => {
      vivo.current = false;
    };
  }, [carregar]);

  /** Erro de carga: volta ao esqueleto e busca de novo, sem recarregar a página. */
  function tentarDeNovo() {
    setErro(null);
    setCarregando(true);
    carregar();
  }

  const funil = useMemo(() => montarFunilLeads(leads), [leads]);

  const filtrados = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    const lista = leads.filter((l) => {
      if (statusFiltro !== "todos" && l.status_relacionamento !== statusFiltro) return false;
      if (soComWhatsapp && !l.telefone_whatsapp) return false;
      if (termo) {
        const alvo = `${l.nome} ${l.email ?? ""} ${l.telefone_whatsapp ?? ""} ${l.telefones_raw ?? ""}`.toLowerCase();
        if (!alvo.includes(termo)) return false;
      }
      return true;
    });
    const ordenada = [...lista];
    if (ordenacao === "interesses") {
      ordenada.sort((a, b) => b.qtd_interesses - a.qtd_interesses || b.id - a.id);
    } else {
      ordenada.sort((a, b) => (a.criado_em < b.criado_em ? 1 : a.criado_em > b.criado_em ? -1 : 0));
    }
    return ordenada;
  }, [leads, statusFiltro, busca, soComWhatsapp, ordenacao]);

  const filtrosAtivos =
    (statusFiltro !== "todos" ? 1 : 0) +
    (busca.trim() !== "" ? 1 : 0) +
    (soComWhatsapp ? 1 : 0);

  function limparFiltros() {
    if (filtrosAtivos === 0) return;
    setStatusFiltro("todos");
    setBusca("");
    setSoComWhatsapp(false);
  }

  // Troca de status otimista. Duas trocas seguidas no mesmo lead: só a resposta da ÚLTIMA vale
  // (uma resposta atrasada da 1ª não sobrescreve a 2ª, nem o erro dela desfaz a 2ª).
  const ultimaTroca = useRef(new Map<number, number>());

  const handlePatch = useCallback(
    async (id: number, patch: LeadPatch) => {
      const anterior = leads.find((l) => l.id === id);
      if (!anterior) return;
      const seq = (ultimaTroca.current.get(id) ?? 0) + 1;
      ultimaTroca.current.set(id, seq);
      const valeAinda = () => ultimaTroca.current.get(id) === seq;
      setLeads((prev) =>
        prev.map((l) =>
          l.id === id
            ? {
                ...l,
                ...("status_relacionamento" in patch && patch.status_relacionamento
                  ? { status_relacionamento: patch.status_relacionamento }
                  : {}),
              }
            : l,
        ),
      );
      try {
        const atualizado = await updateLead(id, patch);
        if (!valeAinda()) return;
        setLeads((prev) =>
          prev.map((l) => (l.id === id ? { ...l, ...atualizado } : l)),
        );
        showSuccessToast(`${anterior.nome}: ${STATUS_RELACIONAMENTO_LABEL[atualizado.status_relacionamento]}`);
      } catch (e) {
        if (valeAinda()) {
          setLeads((prev) =>
            prev.map((l) => (l.id === id ? { ...l, status_relacionamento: anterior.status_relacionamento } : l)),
          );
        }
        showErrorToast(`Erro ao salvar: ${mensagemDeErro(e)}`);
      }
    },
    [leads],
  );

  // Regra do PR 0: erro tem precedência sobre vazio (falha de carga nunca vira "Nenhum lead").
  const estado = estadoDaLista({
    carregando,
    erro,
    total: leads.length,
    totalFiltrado: filtrados.length,
    temDadosAnteriores: false,
  });

  if (estado === "carregando") return <LeadsCarregando />;

  if (estado === "erro" || estado === "erro-com-dados") {
    return (
      <div
        role="alert"
        className="grid justify-items-center gap-2.5 rounded-superficie border border-line bg-[var(--bg-surface)] px-6 py-14 text-center"
      >
        <h2 className="text-lg font-bold text-neg">Erro: não foi possível carregar os leads</h2>
        <p className="max-w-[50ch] text-[var(--text-muted)]">Os leads continuam salvos; nada foi apagado.</p>
        <p className="max-w-[60ch] text-apoio text-[var(--text-muted)]">Detalhe: {erro}</p>
        <Botao variante="primario" className="mt-1.5" onClick={tentarDeNovo}>
          Tentar de novo
        </Botao>
      </div>
    );
  }

  if (estado === "vazio") {
    return (
      <div className="grid justify-items-center gap-2.5 rounded-superficie border border-line bg-[var(--bg-surface)] px-6 py-14 text-center">
        <Users aria-hidden="true" className="size-[34px] text-[var(--text-muted)]" />
        <h2 className="text-lg font-bold text-[var(--text-strong)]">Nenhum lead ainda</h2>
        <p className="max-w-[50ch] text-[var(--text-muted)]">
          Nenhum lead ainda. Importe interessados de um repasse pra começar.
        </p>
        <Link href="/repasses" className={cn(botaoClasses({ variante: "primario" }), "mt-1.5")}>
          Abrir Repasses
        </Link>
      </div>
    );
  }

  return (
    <div>
      <div className={cn(ENTRADA, primeiraVisita && "starting:translate-y-1.5 starting:opacity-0")}>
        <FunilLeads
          funil={funil}
          filtro={statusFiltro}
          onEtapa={(st) => setStatusFiltro((atual) => alternarFiltroEtapa(atual, st))}
        />
      </div>

      <div className={cn("mt-4", ENTRADA, "delay-[120ms]", primeiraVisita && "starting:opacity-0")}>
        {/* Filtros */}
        <section
          aria-label="Filtros dos leads"
          className="flex flex-wrap items-center gap-x-3 gap-y-2.5 rounded-superficie border border-line bg-[var(--bg-surface)] px-4 py-3.5"
        >
          <span className="inline-flex items-center gap-1.5 text-apoio font-semibold text-[var(--text-muted)]">
            <Filter aria-hidden="true" className="size-3.5" /> Filtros:
          </span>

          <FiltroRapido
            opcoes={STATUS_FILTROS}
            valor={statusFiltro}
            onChange={setStatusFiltro}
            ariaLabel="Relacionamento"
          />

          <label className="relative min-w-0 flex-[1_1_220px] sm:max-w-[280px]">
            <span className="sr-only">Buscar lead</span>
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--text-muted)]"
            />
            <input
              type="search"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar nome, e-mail, telefone…"
              autoComplete="off"
              className="min-h-9 w-full rounded-controle border border-line2 bg-[var(--bg-surface)] pl-9 pr-3 text-corpo text-[var(--text-strong)] placeholder:text-[var(--text-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acc"
            />
          </label>

          <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-[13.5px] text-[var(--text-strong)]">
            <input
              type="checkbox"
              checked={soComWhatsapp}
              onChange={(e) => setSoComWhatsapp(e.target.checked)}
              className="m-0 size-[17px] accent-accfill"
            />
            Só com WhatsApp
          </label>

          <label className="inline-flex items-center gap-2 text-apoio text-[var(--text-muted)]">
            Ordenar:
            <SelectBase
              value={ordenacao}
              onChange={(e) => setOrdenacao(e.target.value as Ordenacao)}
            >
              <option value="recente">Mais recentes</option>
              <option value="interesses">Mais carros de interesse</option>
            </SelectBase>
          </label>

          <Botao
            tamanho="sm"
            onClick={limparFiltros}
            disabled={filtrosAtivos === 0}
            aria-label="Limpar todos os filtros"
            title={
              filtrosAtivos > 0
                ? `Limpar ${filtrosAtivos} filtro${filtrosAtivos > 1 ? "s" : ""} ativo${filtrosAtivos > 1 ? "s" : ""}`
                : "Nenhum filtro ativo"
            }
            className={cn(
              "ml-auto",
              filtrosAtivos > 0 &&
                "border-[color-mix(in_srgb,var(--neg)_45%,transparent)] bg-negbg text-neg hover:not-disabled:bg-[color-mix(in_srgb,var(--neg)_20%,transparent)]",
            )}
          >
            <FilterX aria-hidden="true" />
            Limpar filtros
            {filtrosAtivos > 0 && (
              <span className="min-w-5 rounded-[9px] bg-neg px-1.5 text-center text-[11.5px] font-extrabold leading-[18px] text-[var(--bg-surface)]">
                {filtrosAtivos}
              </span>
            )}
          </Botao>
        </section>

        <p className="mb-2.5 mt-3.5 flex flex-wrap items-center gap-1.5 text-corpo text-[var(--text-strong)]" aria-live="polite">
          {filtrosAtivos > 0 ? (
            <>
              Mostrando <b>{filtrados.length.toLocaleString("pt-BR")}</b> de{" "}
              <b>{leads.length.toLocaleString("pt-BR")}</b> leads
              <button
                type="button"
                onClick={limparFiltros}
                className="min-h-7 px-1 font-semibold text-acc underline underline-offset-[3px]"
              >
                Limpar filtros
              </button>
            </>
          ) : (
            <>
              <b>{leads.length.toLocaleString("pt-BR")}</b> leads no total
            </>
          )}
        </p>

        {/* Tabela */}
        <div className="overflow-hidden rounded-superficie border border-line bg-[var(--bg-surface)]">
          {estado === "vazio-filtro" ? (
            <div className="grid justify-items-center gap-2.5 px-6 py-14 text-center">
              <Users aria-hidden="true" className="size-[30px] text-[var(--text-muted)]" />
              <p className="text-[var(--text-muted)]">Nenhum lead com esses filtros.</p>
              <Botao className="mt-1.5" onClick={limparFiltros}>
                Limpar filtros
              </Botao>
            </div>
          ) : (
            <Tabela rotulo="Leads" className={TABELA_LEADS}>
              <thead>
                <tr>
                  <Th>Nome</Th>
                  <Th>Cidade/UF</Th>
                  <Th>WhatsApp</Th>
                  <Th alinhar="direita">Carros</Th>
                  <Th>Relacionamento</Th>
                  <Th>Último contato</Th>
                </tr>
              </thead>
              <tbody>
                {filtrados.map((l) => (
                  <tr key={l.id} className="hover:[&_td]:bg-hov">
                    <Td className="min-w-0">
                      <Link
                        href={`/leads/${l.id}`}
                        className="font-semibold text-[var(--text-strong)] no-underline hover:text-acc hover:underline hover:underline-offset-[3px]"
                      >
                        {l.nome}
                      </Link>
                      {l.email && (
                        <span className="block truncate text-[12.5px] text-[var(--text-muted)]">{l.email}</span>
                      )}
                    </Td>
                    <Td className="text-apoio text-[var(--text-muted)]">{l.cidade_uf ?? "—"}</Td>
                    <Td className="whitespace-nowrap! font-mono text-apoio max-md:text-[var(--text-muted)]">
                      {l.telefone_whatsapp ?? (
                        <span className="font-bold text-warn" title="Sem WhatsApp">
                          —
                        </span>
                      )}
                    </Td>
                    <Td
                      alinhar="direita"
                      className="font-semibold"
                      title={`${l.qtd_interesses} carro${l.qtd_interesses === 1 ? "" : "s"} de interesse`}
                    >
                      {l.qtd_interesses}
                    </Td>
                    <Td className="max-md:col-span-full">
                      <StatusSelect
                        value={l.status_relacionamento}
                        onChange={(v) => void handlePatch(l.id, { status_relacionamento: v })}
                        nome={l.nome}
                      />
                    </Td>
                    <Td className="text-apoio text-[var(--text-muted)]">{formatDataBR(l.atualizado_em)}</Td>
                  </tr>
                ))}
              </tbody>
            </Tabela>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Tabela dos Leads (`.lt` do protótipo): linhas de 56 px com quebra de texto; a partir de
 * 768 px, layout fixo com as larguras do protótipo (27/16/17/9/17/14%) para "Relacionamento"
 * e "Último contato" não serem cortados. Abaixo disso, cada lead vira um cartão de 2 colunas.
 */
// O cartão é só de tela: no papel (A4 com margem ≈ 680 px, abaixo de 768) continua tabela com
// cabeçalho, como antes da repaginada.
const TABELA_LEADS = cn(
  "[&_td]:h-14 [&_td]:whitespace-normal",
  "md:table-fixed md:[&_th:nth-child(1)]:w-[27%] md:[&_th:nth-child(2)]:w-[16%] md:[&_th:nth-child(3)]:w-[17%]",
  "md:[&_th:nth-child(4)]:w-[9%] md:[&_th:nth-child(5)]:w-[17%] md:[&_th:nth-child(6)]:w-[14%]",
  "max-md:not-print:block max-md:not-print:[&_thead]:hidden max-md:not-print:[&_tbody]:block",
  "max-md:not-print:[&_tr]:grid max-md:not-print:[&_tr]:grid-cols-[minmax(0,1fr)_auto] max-md:not-print:[&_tr]:gap-x-3 max-md:not-print:[&_tr]:gap-y-1.5",
  "max-md:not-print:[&_tr]:border-b max-md:not-print:[&_tr]:border-line max-md:not-print:[&_tr]:px-3.5 max-md:not-print:[&_tr]:py-3 max-md:not-print:[&_tbody_tr:last-child]:border-b-0",
  "max-md:not-print:[&_td]:block max-md:not-print:[&_td]:h-auto max-md:not-print:[&_td]:border-0 max-md:not-print:[&_td]:p-0!",
);

// ─── Subcomponentes ───────────────────────────────────────────────────────────

function LeadsCarregando() {
  return (
    <div aria-busy="true">
      <p role="status" className="mb-3 text-[var(--text-muted)]">Carregando leads…</p>
      <div aria-hidden="true" className="mb-4 flex rounded-superficie border border-line bg-[var(--bg-surface)] p-1.5">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="grid flex-[1_0_112px] gap-2 px-3.5 py-3">
            <Esqueleto className="w-[70px]" />
            <Esqueleto className="h-[22px] w-10" />
          </div>
        ))}
      </div>
      <div aria-hidden="true" className="rounded-superficie border border-line bg-[var(--bg-surface)]">
        {Array.from({ length: 7 }, (_, i) => (
          <div
            key={i}
            className="grid h-14 grid-cols-[1.6fr_1fr_1fr_.5fr_1fr_1fr] items-center gap-5 border-b border-line px-4 last:border-b-0"
          >
            <Esqueleto />
            <Esqueleto className="w-[70%]" />
            <Esqueleto className="w-[80%]" />
            <Esqueleto className="w-[30%]" />
            <Esqueleto className="w-[70%]" />
            <Esqueleto className="w-[60%]" />
          </div>
        ))}
      </div>
    </div>
  );
}

function Esqueleto({ className }: { className?: string }) {
  return (
    <span className={cn("block h-3 rounded-md bg-line animate-pulse motion-reduce:animate-none", className)} />
  );
}

/** Select no estilo `.sel.sm` do protótipo (seta própria, sem a do sistema). */
function SelectBase({
  className,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={cn("relative inline-flex", className)}>
      <select
        {...props}
        className="min-h-[34px] w-full appearance-none rounded-controle border border-line2 bg-[var(--bg-surface)] pl-3 pr-8 text-apoio font-semibold text-[var(--text-strong)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acc"
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[var(--text-muted)]"
      />
    </span>
  );
}

function StatusSelect({
  value,
  onChange,
  nome,
}: {
  value: StatusRelacionamento;
  onChange: (v: StatusRelacionamento) => void;
  nome: string;
}) {
  return (
    <SelectBase
      aria-label={`Relacionamento de ${nome}`}
      className="w-full max-w-[150px] max-md:max-w-none"
      value={value}
      onChange={(e) => onChange(e.target.value as StatusRelacionamento)}
    >
      {STATUS_RELACIONAMENTO_VALUES.map((v) => (
        <option key={v} value={v}>
          {STATUS_RELACIONAMENTO_LABEL[v]}
        </option>
      ))}
    </SelectBase>
  );
}

/** ISO timestamp → DD/MM/YYYY. */
function formatDataBR(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${d.getFullYear()}`;
}
