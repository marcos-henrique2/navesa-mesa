"use client";

/**
 * Modal "Relatório da mesa" (mockup §1b). Gerar = criar rodada, num clique:
 * `mesa_criar_rodada` (idempotente pela chave criada ao abrir) → XLSX a partir
 * dos itens com ID → download. Se o banco falhar, nada é baixado.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Download, Loader2, Lock, X } from "lucide-react";
import type { VeiculoExportavel } from "@/lib/export/colunas-estoque";
import {
  baixarBlob,
  COLUNAS_EXTRAS_MESA,
  construirDefMesa,
  FORMATO_ARQUIVO_MESA,
  gerarXlsxMesa,
  nomeArquivoMesa,
  ROTULOS_FIXOS_VISIVEIS,
} from "@/lib/mesa/xlsx-mesa";
import { itensComId, itensDaRodada, separarParaRodada } from "@/lib/mesa/rodada";
import { criarRodada, rodadasComChassis, type ChassiEmRodada } from "@/lib/mesa/queries";
import { rotuloRodada, type FiltrosRodada } from "@/lib/mesa/tipos";
import { showErrorToast, showSuccessToast } from "@/components/ui/Toast";
import { cn, formatInt } from "@/lib/utils";

export type GerarRodadaModalProps = {
  open: boolean;
  onClose: () => void;
  veiculos: VeiculoExportavel[];
  filtros: FiltrosRodada;
};

const STATUS_ABERTOS = new Set(["aguardando_planilha", "decidida", "publicando", "publicada"]);

export function GerarRodadaModal({ open, onClose, veiculos, filtros }: GerarRodadaModalProps) {
  if (!open) return null;
  return <ModalAberto onClose={onClose} veiculos={veiculos} filtros={filtros} />;
}

function ModalAberto({ onClose, veiculos: veiculosTela, filtros }: Omit<GerarRodadaModalProps, "open">) {
  const router = useRouter();
  // Uma chave por abertura do modal: duplo clique ou "Tentar de novo" não criam 2 rodadas.
  const [chave] = useState(() => crypto.randomUUID());
  const [extras, setExtras] = useState<string[]>([]);
  const [incluirObs, setIncluirObs] = useState(false);
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [emOutras, setEmOutras] = useState<ChassiEmRodada[]>([]);
  const [verPlacas, setVerPlacas] = useState(false);
  const primeiroRef = useRef<HTMLButtonElement | null>(null);

  const { aptos: veiculos, excluidos: semPlaca } = useMemo(() => separarParaRodada(veiculosTela), [veiculosTela]);
  const chassis = useMemo(() => veiculos.map((v) => v.chassi), [veiculos]);

  useEffect(() => {
    primeiroRef.current?.focus();
    let vivo = true;
    rodadasComChassis(chassis)
      .then((r) => {
        if (vivo) setEmOutras(r.filter((x) => STATUS_ABERTOS.has(x.status)));
      })
      .catch(() => {
        // Aviso opcional: sem ele, a geração segue normal.
      });
    return () => {
      vivo = false;
    };
  }, [chassis]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !gerando) onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [gerando, onClose]);

  const placasEmOutras = useMemo(() => {
    const m = new Map<string, ChassiEmRodada>();
    for (const r of emOutras) if (!m.has(r.chassi)) m.set(r.chassi, r);
    return [...m.values()];
  }, [emOutras]);

  async function gerar() {
    if (gerando || veiculos.length === 0) return;
    setGerando(true);
    setErro(null);
    const def = construirDefMesa({ extras, incluirObservacao: incluirObs });
    const novos = itensDaRodada(veiculos);
    let criada;
    try {
      criada = await criarRodada({
        chave_idempotencia: chave,
        filtros,
        relatorio_def: def,
        formato_arquivo: FORMATO_ARQUIVO_MESA,
        itens: novos,
      });
    } catch (e) {
      setErro(`Não consegui criar a rodada (${e instanceof Error ? e.message : "erro desconhecido"}). Nada foi baixado.`);
      setGerando(false);
      return;
    }

    const rotulo = rotuloRodada(criada.numero);
    const abrir = { label: "Abrir rodada →", onClick: () => router.push(`/mesa/${criada.numero}`) };
    const criadoEm = new Date().toISOString();
    try {
      const cab = { id: criada.rodada_id, numero: criada.numero, criado_em: criadoEm, filtros };
      const blob = await gerarXlsxMesa(cab, def, itensComId(novos, criada.itens));
      const nome = nomeArquivoMesa(cab);
      baixarBlob(blob, nome);
      showSuccessToast(`Rodada ${rotulo} criada · ${formatInt(novos.length)} carros · ${nome} baixado`, { acao: abrir, duracaoMs: 8000 });
    } catch {
      showErrorToast(`Rodada ${rotulo} criada, mas o arquivo falhou. Baixe de novo em Mesa de precificação.`, { acao: abrir, duracaoMs: 10000 });
    }
    setGerando(false);
    onClose();
  }

  const linhasFiltro = [
    { rotulo: "Loja", valor: filtros.loja ?? "TODAS" },
    ...(filtros.patio ? [{ rotulo: "Pátio", valor: filtros.patio }] : []),
    ...filtros.extras,
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={() => !gerando && onClose()}
      role="dialog"
      aria-modal="true"
      aria-labelledby="mesa-modal-titulo"
    >
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl border border-[var(--border-soft)] bg-[var(--bg-surface)] p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h2 id="mesa-modal-titulo" className="text-lg font-bold text-[var(--text-strong)]">Relatório da mesa</h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Gera o Excel para o gerente e o diretor preencherem. Cria uma rodada nova em Mesa de precificação.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={gerando}
            className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-muted)] disabled:opacity-50"
            aria-label="Fechar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {erro && (
          <div role="alert" className="mb-3 flex items-start gap-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="flex-1">{erro}</span>
            <button type="button" onClick={gerar} className="font-semibold underline">Tentar de novo</button>
          </div>
        )}

        <div className="flex-1 space-y-5 overflow-y-auto pr-1 text-sm">
          <section>
            <p className="mb-1.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Filtros da tela de Estoque <span className="normal-case tracking-normal">(só leitura)</span>
            </p>
            <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-md border border-[var(--border-soft)] bg-[var(--bg-muted)] px-3 py-2 text-xs text-[var(--text-body)]">
              {linhasFiltro.map((f) => (
                <span key={f.rotulo}>
                  <span className="text-[var(--text-muted)]">{f.rotulo}:</span> {f.valor}
                </span>
              ))}
            </div>
            {veiculos.length === 0 ? (
              <p className="mt-2 text-sm font-medium text-amber-700 dark:text-amber-400">Nenhum carro nos filtros atuais.</p>
            ) : (
              <p className="mt-2 text-sm text-[var(--text-strong)]">
                ▸ <strong>{formatInt(veiculos.length)}</strong> carro{veiculos.length === 1 ? "" : "s"} vão para a planilha
              </p>
            )}
            <p className="text-xs text-[var(--text-muted)]">Ajustar filtros? Feche e mude na tela de Estoque.</p>

            {semPlaca.length > 0 && (
              <p className="mt-3 flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  {semPlaca.length} carro{semPlaca.length === 1 ? " ficou" : "s ficaram"} de fora por estar sem placa ou chassi no NBS
                  {": "}
                  {semPlaca.slice(0, 5).map((v) => (typeof v.chassi === "string" && v.chassi.trim()) || v.modelo || "sem identificação").join(", ")}
                  {semPlaca.length > 5 ? "…" : ""}. Corrija no NBS e gere outra rodada para ele{semPlaca.length === 1 ? "" : "s"}.
                </span>
              </p>
            )}

            {placasEmOutras.length > 0 && (
              <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
                <p className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span className="flex-1">
                    {placasEmOutras.length} carro{placasEmOutras.length === 1 ? " já está" : "s já estão"} em outra rodada aberta. Vão entrar nesta também; a mais nova vale no upload.
                  </span>
                  <button type="button" onClick={() => setVerPlacas((v) => !v)} className="font-semibold underline">
                    {verPlacas ? "ocultar placas" : "ver placas"}
                  </button>
                </p>
                {verPlacas && (
                  <ul className="mt-1.5 space-y-0.5 pl-5">
                    {placasEmOutras.map((p) => (
                      <li key={p.chassi}>
                        <span className="font-mono">{p.placa}</span> · {rotuloRodada(p.numero)} ({new Date(p.criado_em).toLocaleDateString("pt-BR")})
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </section>

          <section>
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Colunas fixas (sempre saem, nesta ordem)
            </p>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {ROTULOS_FIXOS_VISIVEIS.map((r) => {
                const editavel = r.startsWith("Mínimo") || r.startsWith("Compre");
                return (
                  <span key={r} title="Coluna obrigatória da mesa" className="inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
                    <input type="checkbox" checked disabled className="h-3.5 w-3.5" aria-label={`${r} (obrigatória)`} />
                    {r}
                    {editavel && (
                      <span className="rounded bg-amber-100 px-1 text-[11px] font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">editável</span>
                    )}
                  </span>
                );
              })}
            </div>
            <p className="mt-1 flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
              <Lock className="h-3 w-3" /> ID e chassi vão em colunas ocultas, para o upload reconhecer cada carro.
            </p>
          </section>

          <section>
            <p className="mb-1.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Colunas extras (opcional)
              <span className="normal-case tracking-normal">{extras.length} selecionada{extras.length === 1 ? "" : "s"}</span>
            </p>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {COLUNAS_EXTRAS_MESA.map((c) => (
                <label key={c.key} className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-body)]">
                  <input
                    type="checkbox"
                    checked={extras.includes(c.key)}
                    disabled={gerando}
                    onChange={() =>
                      setExtras((prev) => (prev.includes(c.key) ? prev.filter((k) => k !== c.key) : [...prev, c.key]))
                    }
                    className="h-3.5 w-3.5 accent-[var(--brand-700)]"
                  />
                  {c.label}
                </label>
              ))}
            </div>
            <p className="mt-1 text-[11px] text-[var(--text-muted)]">Entram entre &quot;Valoriza&quot; e &quot;Mínimo&quot;, só leitura.</p>
          </section>

          <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-[var(--text-body)]">
            <input
              type="checkbox"
              checked={incluirObs}
              disabled={gerando}
              onChange={(e) => setIncluirObs(e.target.checked)}
              className="h-4 w-4 accent-[var(--brand-700)]"
            />
            Incluir coluna &quot;Observação&quot; (editável, opcional)
          </label>
        </div>

        <div className="mt-5 flex justify-end gap-2 border-t border-[var(--border-soft)] pt-4">
          <button
            type="button"
            onClick={onClose}
            disabled={gerando}
            className="rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-body)] hover:bg-[var(--bg-muted)] disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            ref={primeiroRef}
            type="button"
            onClick={gerar}
            disabled={gerando || veiculos.length === 0}
            className={cn(
              "inline-flex items-center gap-2 rounded-md bg-[var(--brand-700)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--brand-800)] disabled:cursor-not-allowed disabled:opacity-50",
            )}
          >
            {gerando ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : <Download className="h-4 w-4" />}
            {gerando ? "Gerando…" : "Gerar e criar rodada"}
          </button>
        </div>
      </div>
    </div>
  );
}
