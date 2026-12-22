"use client";

/**
 * Modal do "Relatório customizado" de vendas (painel Vendas Usados, aba Vendas).
 *
 * Mesmo padrão do relatório customizado do Estoque (ConfigurarRelatorioEstoqueModal):
 * colunas em grupos colapsáveis, seção "Ordem de exportação" (subir/descer) e a última
 * escolha lembrada na sessão (usePersistedState). Aqui entram também período De/Até
 * (livre, pode atravessar meses), loja (padrão: a aberta no painel) e consignados.
 *
 * Os dados saem da base do painel (`carregarBase`, vendas do grupo via RLS do usuário
 * logado), não só do mês carregado na tela.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, ChevronUp, FileSpreadsheet, X } from "lucide-react";
import type { BaseVendasMatriz } from "@/lib/export/vendas-matriz/coletar-dados";
import type { LojaPainel } from "@/lib/export/vendas-matriz/lojas-painel";
import {
  COLUNAS_VENDAS,
  COLUNAS_VENDAS_FIXAS,
  COLUNAS_VENDAS_PADRAO,
  GRUPOS_VENDAS,
  construirDefVendas,
  montarLinhasRelatorioVendas,
  GRUPO_VENDAS_LABEL,
  periodoPadrao,
  periodoValido as periodoEhValido,
  reconciliarOrdemVendas,
  type GrupoColunaVendas,
} from "@/lib/export/relatorio/vendas";
import { ariaLabelMoverItem, mensagemItemMovido, moverItemOrdem } from "@/lib/export/ordem-colunas-estoque";
import { usePersistedState } from "@/lib/hooks/usePersistedState";
import { showErrorToast, showSuccessToast } from "@/components/ui/Toast";
import { SegmentedToggle } from "@/components/ui/SegmentedToggle";

const TODAS = "todas";

const OPCOES_CONSIG = [
  { valor: "incluir", label: "Incluir" },
  { valor: "excluir", label: "Excluir" },
] as const;
type OpcaoConsig = (typeof OPCOES_CONSIG)[number]["valor"];

const classeCampo =
  "h-9 w-full rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-2 text-sm text-[var(--text-body)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-700)]";

export type RelatorioVendasModalProps = {
  open: boolean;
  onClose: () => void;
  /** Loja aberta no painel (padrão do filtro). */
  codEmpresa: number;
  mes: number;
  ano: number;
  /** Lojas oferecidas no seletor (as do painel). */
  lojas: readonly LojaPainel[];
  nomeLoja: (cod: number) => string;
  carregarBase: () => Promise<BaseVendasMatriz>;
};

export function RelatorioVendasModal({ open, onClose, codEmpresa, mes, ano, lojas, nomeLoja, carregarBase }: RelatorioVendasModalProps) {
  const [colunasSel, setColunasSel] = usePersistedState<string[]>("vendas:relatorioCustom:colunas", [...COLUNAS_VENDAS_PADRAO]);
  const [ordemSalva, setOrdemSalva] = usePersistedState<string[]>("vendas:relatorioCustom:ordem", []);
  const ordem = useMemo(() => reconciliarOrdemVendas(ordemSalva, colunasSel), [ordemSalva, colunasSel]);
  // Grava a ordem reconciliada (como no Estoque): coluna marcada depois entra sempre no FIM.
  useEffect(() => {
    if (ordem.length !== ordemSalva.length || ordem.some((k, i) => k !== ordemSalva[i])) setOrdemSalva(ordem);
  }, [ordem, ordemSalva, setOrdemSalva]);

  const [periodo, setPeriodo] = useState(() => periodoPadrao(mes, ano));
  const [loja, setLoja] = useState<string>(String(codEmpresa));
  const [consig, setConsig] = useState<OpcaoConsig>("incluir");
  const [gruposAbertos, setGruposAbertos] = useState<ReadonlySet<GrupoColunaVendas>>(() => new Set(GRUPOS_VENDAS));
  const [ordemAberta, setOrdemAberta] = useState(true);
  const [mensagemOrdem, setMensagemOrdem] = useState("");
  const [exportando, setExportando] = useState(false);
  const deRef = useRef<HTMLInputElement | null>(null);
  // Foco nos botões subir/descer depois de mover (mesmo padrão do ConfigurarRelatorioEstoqueModal).
  const [focoOrdemPendente, setFocoOrdemPendente] = useState<string | null>(null);
  const botoesOrdemRef = useRef<Map<string, HTMLButtonElement>>(new Map());

  useEffect(() => {
    if (focoOrdemPendente == null) return;
    const id = requestAnimationFrame(() => {
      botoesOrdemRef.current.get(focoOrdemPendente)?.focus();
      setFocoOrdemPendente(null);
    });
    return () => cancelAnimationFrame(id);
  }, [focoOrdemPendente]);

  // A cada abertura: período do mês aberto e a loja aberta no painel (as colunas ficam lembradas).
  const [abriuComo, setAbriuComo] = useState(open);
  if (open !== abriuComo) {
    setAbriuComo(open);
    if (open) {
      setPeriodo(periodoPadrao(mes, ano));
      setLoja(String(codEmpresa));
      setConsig("incluir");
    }
  }

  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => deRef.current?.focus());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  const selecionadas = new Set([...colunasSel, ...COLUNAS_VENDAS_FIXAS]);
  const periodoValido = periodoEhValido(periodo.de, periodo.ate);
  const nenhumaColuna = ordem.length === 0;
  const bloqueado = exportando || nenhumaColuna || !periodoValido;
  const opcoesLoja = lojas.some((l) => l.cod === codEmpresa) ? lojas : [{ cod: codEmpresa, nome: nomeLoja(codEmpresa), qtd: 0 }, ...lojas];

  function toggleColuna(key: string) {
    if (COLUNAS_VENDAS_FIXAS.includes(key)) return;
    setColunasSel((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  }

  function toggleGrupo(g: GrupoColunaVendas) {
    setGruposAbertos((prev) => {
      const next = new Set(prev);
      if (next.has(g)) next.delete(g);
      else next.add(g);
      return next;
    });
  }

  function mover(indice: number, direcao: "cima" | "baixo") {
    const key = ordem[indice];
    if (key == null) return;
    setOrdemSalva(moverItemOrdem(ordem, indice, direcao));
    const label = COLUNAS_VENDAS.find((c) => c.key === key)?.label ?? key;
    setMensagemOrdem(mensagemItemMovido(label, direcao === "cima" ? indice : indice + 2, ordem.length));
    setFocoOrdemPendente(`${key}:${direcao}`);
  }

  async function exportar() {
    if (bloqueado) return;
    setExportando(true);
    try {
      const { baixarRelatorioVendas, nomeArquivoVendas } = await import("@/lib/export/relatorio/vendas-xlsx");
      const cod = loja === TODAS ? null : Number(loja);
      const nome = cod == null ? "Todas as lojas" : nomeLoja(cod);
      const base = await carregarBase();
      const linhas = montarLinhasRelatorioVendas(base, { de: periodo.de, ate: periodo.ate, codEmpresa: cod, incluirConsignados: consig === "incluir" }, nomeLoja);
      const def = construirDefVendas({ colunas: ordem, nomeLoja: nome, de: periodo.de, ate: periodo.ate });
      const arquivo = nomeArquivoVendas(nome, periodo.de, periodo.ate);
      await baixarRelatorioVendas(def, linhas, arquivo);
      showSuccessToast(`${arquivo} baixado (${linhas.length} venda${linhas.length === 1 ? "" : "s"})`);
      onClose();
    } catch (err) {
      console.error("Falha ao gerar relatório customizado de vendas:", err);
      showErrorToast("Erro ao gerar o relatório de vendas. Tente novamente.");
    } finally {
      setExportando(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Relatório customizado de vendas"
    >
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl border border-[var(--border-soft)] bg-[var(--bg-surface)] p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-[var(--text-strong)]">Relatório customizado de vendas</h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Escolha o período, a loja e as colunas. O arquivo já vem com filtro em todas as colunas.
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-muted)]" aria-label="Fechar">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto pr-1">
          <div className="grid grid-cols-1 gap-3 px-2 pb-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs font-medium text-[var(--text-muted)]">
              De
              <input
                ref={deRef}
                type="date"
                value={periodo.de}
                onChange={(e) => setPeriodo((p) => ({ ...p, de: e.target.value }))}
                className={classeCampo}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-[var(--text-muted)]">
              Até
              <input type="date" value={periodo.ate} onChange={(e) => setPeriodo((p) => ({ ...p, ate: e.target.value }))} className={classeCampo} />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-[var(--text-muted)]">
              Loja
              <select value={loja} onChange={(e) => setLoja(e.target.value)} className={classeCampo}>
                {opcoesLoja.map((l) => (
                  <option key={l.cod} value={String(l.cod)}>
                    {l.nome}
                  </option>
                ))}
                <option value={TODAS}>Todas as lojas</option>
              </select>
            </label>
            <div className="flex flex-col gap-1 text-xs font-medium text-[var(--text-muted)]">
              Consignados
              <SegmentedToggle<OpcaoConsig> opcoes={OPCOES_CONSIG} valor={consig} onChange={setConsig} ariaLabel="Consignados" />
            </div>
            {!periodoValido && (
              <p className="text-xs text-amber-600 sm:col-span-2 dark:text-amber-400" role="alert">
                Informe as duas datas, com &quot;De&quot; antes ou igual a &quot;Até&quot;.
              </p>
            )}
          </div>

          <div className="mb-2 border-t border-[var(--border-soft)]" />

          {GRUPOS_VENDAS.map((grupo) => {
            const todas = COLUNAS_VENDAS.filter((c) => c.grupo === grupo);
            const aberto = gruposAbertos.has(grupo);
            const painelId = `grupo-vendas-${grupo}`;
            const marcadas = todas.filter((c) => selecionadas.has(c.key)).length;
            return (
              <div key={grupo} className="mb-1">
                <button
                  type="button"
                  aria-expanded={aberto}
                  aria-controls={painelId}
                  onClick={() => toggleGrupo(grupo)}
                  className="flex min-h-[40px] w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm font-semibold text-[var(--text-strong)] hover:bg-[var(--bg-muted)]"
                >
                  {aberto ? <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" /> : <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />}
                  <span>
                    {GRUPO_VENDAS_LABEL[grupo]} ({marcadas}/{todas.length})
                  </span>
                </button>
                {aberto && (
                  <div id={painelId} className="grid grid-cols-1 gap-x-4 gap-y-1 pb-2 pl-2 sm:grid-cols-2">
                    {todas.map((c) => (
                      <label
                        key={c.key}
                        title={COLUNAS_VENDAS_FIXAS.includes(c.key) ? "Sempre incluída" : undefined}
                        className={`flex min-h-[40px] items-center gap-2 rounded-md px-2 py-1.5 text-sm text-[var(--text-body)] ${COLUNAS_VENDAS_FIXAS.includes(c.key) ? "cursor-default" : "cursor-pointer hover:bg-[var(--bg-muted)]"}`}
                      >
                        <input
                          type="checkbox"
                          checked={selecionadas.has(c.key)}
                          disabled={COLUNAS_VENDAS_FIXAS.includes(c.key)}
                          onChange={() => toggleColuna(c.key)}
                          className="h-4 w-4 accent-[var(--brand-700)] disabled:opacity-60"
                        />
                        <span>{c.label}</span>
                        {COLUNAS_VENDAS_FIXAS.includes(c.key) && <span className="text-xs text-[var(--text-muted)]">sempre incluída</span>}
                      </label>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          {ordem.length >= 2 && (
            <>
              <div className="my-3 border-t border-[var(--border-soft)]" />
              <section aria-labelledby="ordem-vendas-heading" className="px-2 pb-2">
                <button
                  type="button"
                  aria-expanded={ordemAberta}
                  aria-controls="ordem-vendas-painel"
                  onClick={() => setOrdemAberta((v) => !v)}
                  className="flex min-h-[40px] w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm font-semibold text-[var(--text-strong)] hover:bg-[var(--bg-muted)]"
                >
                  {ordemAberta ? <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" /> : <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />}
                  <span id="ordem-vendas-heading">Ordem de exportação ({ordem.length} colunas)</span>
                </button>
                <div aria-live="polite" className="sr-only">
                  {mensagemOrdem}
                </div>
                {ordemAberta && (
                  <div id="ordem-vendas-painel" className="flex flex-col gap-1 pl-2">
                    {ordem.map((key, idx) => {
                      const col = COLUNAS_VENDAS.find((c) => c.key === key);
                      if (!col) return null;
                      return (
                        <div key={key} className="flex min-h-[40px] items-center gap-2 rounded-md px-2 py-1.5 text-sm text-[var(--text-body)]">
                          <span className="min-w-0 flex-1 truncate">
                            {col.label} <span className="text-xs text-[var(--text-muted)]">— {GRUPO_VENDAS_LABEL[col.grupo]}</span>
                          </span>
                          <button
                            type="button"
                            ref={(el) => {
                              if (el) botoesOrdemRef.current.set(`${key}:cima`, el);
                              else botoesOrdemRef.current.delete(`${key}:cima`);
                            }}
                            onClick={() => mover(idx, "cima")}
                            disabled={idx === 0}
                            aria-label={ariaLabelMoverItem(col.label, idx + 1, ordem.length, "cima")}
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-muted)] disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <ChevronUp className="h-4 w-4" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            ref={(el) => {
                              if (el) botoesOrdemRef.current.set(`${key}:baixo`, el);
                              else botoesOrdemRef.current.delete(`${key}:baixo`);
                            }}
                            onClick={() => mover(idx, "baixo")}
                            disabled={idx === ordem.length - 1}
                            aria-label={ariaLabelMoverItem(col.label, idx + 1, ordem.length, "baixo")}
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-muted)] disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <ChevronDown className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          )}
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          {nenhumaColuna && <span className="mr-auto text-xs text-[var(--text-muted)]">Marque pelo menos uma coluna.</span>}
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-4 py-2 text-sm text-[var(--text-body)] hover:bg-[var(--bg-muted)]"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={exportar}
            disabled={bloqueado}
            className="inline-flex items-center gap-2 rounded-md bg-[var(--brand-700)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--brand-800)] disabled:opacity-50"
          >
            <FileSpreadsheet className="h-4 w-4" />
            {exportando ? "Gerando…" : "Exportar"}
          </button>
        </div>
      </div>
    </div>
  );
}
