"use client";

/** `/mesa`: rodadas geradas pelo "Relatório da mesa" (mockup §3). */

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowRight, Download, FileSpreadsheet, MoreHorizontal, Upload } from "lucide-react";
import { ExportDropdown } from "@/components/ui/ExportDropdown";
import { SkeletonBar, SkeletonCard } from "@/components/ui/Skeleton";
import { showErrorToast, showSuccessToast } from "@/components/ui/Toast";
import { cn, formatInt } from "@/lib/utils";
import { guardarArquivoPendente } from "@/lib/mesa/arquivo";
import { checarArquivoMesa, lerArquivoMesa, mensagemErroArquivoMesa } from "@/lib/mesa/parser-upload";
import { cancelarRodada, carregarItens, carregarRodada, excluirRodada, listarRodadas } from "@/lib/mesa/queries";
import { rotuloRodada, type RodadaResumo, type StatusRodada } from "@/lib/mesa/tipos";
import { baixarBlob, gerarXlsxMesa, nomeArquivoMesa } from "@/lib/mesa/xlsx-mesa";
import {
  BOTAO_PRIMARIO,
  BOTAO_SECUNDARIO,
  dataHoraCurta,
  FaixaErro,
  passoDaRodada,
  StatusRodadaBadge,
} from "@/components/mesa/comum";

type FiltroCard = "todas" | StatusRodada;

const CARDS: { key: StatusRodada; label: string }[] = [
  { key: "aguardando_planilha", label: "Aguardando planilha" },
  { key: "decidida", label: "Decididas" },
  { key: "publicando", label: "Publicando" },
  { key: "publicada", label: "Publicadas" },
  { key: "conferida", label: "Conferidas" },
];

function resumoFiltros(r: RodadaResumo): string {
  const f = r.filtros;
  const partes = [f?.loja ?? "TODAS", ...(f?.patio ? [f.patio] : []), ...(f?.extras ?? []).map((e) => e.valor)];
  return partes.join(" · ");
}

export async function baixarDeNovo(numero: number): Promise<void> {
  const r = await carregarRodada(numero);
  if (!r) throw new Error("Rodada não encontrada");
  const itens = await carregarItens(r.resumo.id);
  const cab = { id: r.resumo.id, numero: r.resumo.numero, criado_em: r.resumo.criado_em, filtros: r.resumo.filtros };
  baixarBlob(await gerarXlsxMesa(cab, r.relatorioDef, itens), nomeArquivoMesa(cab));
}

export function ListaRodadas() {
  const router = useRouter();
  const [rodadas, setRodadas] = useState<RodadaResumo[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<FiltroCard>("todas");
  const [lendo, setLendo] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const carregar = useCallback(async () => {
    setErro(null);
    try {
      setRodadas(await listarRodadas());
    } catch (e) {
      setErro(e instanceof Error ? e.message : "erro desconhecido");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial async via Supabase (mesmo padrão do RepassesLista)
    void carregar();
  }, [carregar]);

  async function escolherArquivo(file: File) {
    const erroFmt = checarArquivoMesa(file.name, file.size);
    if (erroFmt) {
      showErrorToast(mensagemErroArquivoMesa(erroFmt));
      return;
    }
    setLendo(true);
    try {
      const lido = await lerArquivoMesa(await file.arrayBuffer());
      if (!lido.ok) {
        showErrorToast(mensagemErroArquivoMesa(lido.erro));
        return;
      }
      const lista = rodadas ?? (await listarRodadas());
      const m = lido.marca;
      const alvo = m ? lista.find((r) => (m.rodadaId ? r.id === m.rodadaId : r.numero === m.numero)) : undefined;
      if (!alvo) {
        showErrorToast(
          "Não achei a identificação da rodada. Alguém pode ter copiado os dados para um arquivo novo. Abra a rodada na lista e suba por lá, ou digite os valores.",
          { duracaoMs: 8000 },
        );
        return;
      }
      guardarArquivoPendente(alvo.numero, file);
      router.push(`/mesa/${alvo.numero}/upload`);
    } finally {
      setLendo(false);
    }
  }

  async function acaoBaixar(r: RodadaResumo) {
    try {
      await baixarDeNovo(r.numero);
    } catch (e) {
      showErrorToast(`Não consegui gerar o arquivo da ${rotuloRodada(r.numero)}: ${e instanceof Error ? e.message : "erro"}`);
    }
  }

  async function acaoExcluir(r: RodadaResumo) {
    if (!window.confirm(`Excluir a rodada ${rotuloRodada(r.numero)}? Ela ainda não recebeu planilha; isso não tem volta.`)) return;
    try {
      await excluirRodada(r.id);
      showSuccessToast(`Rodada ${rotuloRodada(r.numero)} excluída`);
      void carregar();
    } catch (e) {
      showErrorToast(e instanceof Error ? e.message : "Não consegui excluir");
    }
  }

  async function acaoCancelar(r: RodadaResumo) {
    const motivo = window.prompt(`Cancelar a rodada ${rotuloRodada(r.numero)}? O histórico fica guardado. Motivo (opcional):`, "");
    if (motivo === null) return;
    try {
      await cancelarRodada(r.id, motivo.trim() || null);
      showSuccessToast(`Rodada ${rotuloRodada(r.numero)} cancelada`);
      void carregar();
    } catch (e) {
      showErrorToast(e instanceof Error ? e.message : "Não consegui cancelar");
    }
  }

  const vazio = rodadas != null && rodadas.length === 0;
  const visiveis = (rodadas ?? []).filter((r) => filtro === "todas" || r.status === filtro);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-[var(--text-muted)]">Rodadas geradas pelo &quot;Relatório da mesa&quot; na tela de Estoque.</p>
        <div className="ml-auto">
          {vazio ? (
            <Link href="/veiculos" className={BOTAO_PRIMARIO}>Ir para Estoque</Link>
          ) : (
            <>
              <input
                ref={inputRef}
                type="file"
                accept=".xlsx"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void escolherArquivo(f);
                }}
              />
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                disabled={lendo || erro != null}
                title={erro != null ? "Sem conexão com o banco" : undefined}
                className={BOTAO_PRIMARIO}
              >
                <Upload className="h-4 w-4" /> {lendo ? "Lendo…" : "Subir planilha preenchida"}
              </button>
            </>
          )}
        </div>
      </div>

      {erro && <FaixaErro mensagem={`Não consegui carregar as rodadas. (${erro})`} onTentar={carregar} />}

      {rodadas == null && !erro && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {CARDS.map((c, i) => <SkeletonCard key={c.key} delay={i * 60} />)}
          </div>
          <div className="space-y-3 rounded-xl border border-[var(--border-soft)] bg-[var(--bg-surface)] p-4">
            {[0, 1, 2, 3].map((i) => <SkeletonBar key={i} h="h-6" delay={i * 80} />)}
          </div>
        </>
      )}

      {vazio && (
        <div className="rounded-xl border border-dashed border-[var(--border-base)] bg-[var(--bg-surface)] p-12 text-center">
          <FileSpreadsheet className="mx-auto h-10 w-10 text-[var(--text-subtle)]" />
          <p className="mt-3 font-medium text-[var(--text-strong)]">Nenhuma rodada ainda.</p>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Gere a primeira na tela de Estoque: filtre os carros e use <strong>Relatório gerencial ▾ → Relatório da mesa</strong>.
          </p>
        </div>
      )}

      {rodadas != null && rodadas.length > 0 && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {CARDS.map((c) => {
              const n = rodadas.filter((r) => r.status === c.key).length;
              const ativo = filtro === c.key;
              return (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => setFiltro(ativo ? "todas" : c.key)}
                  aria-pressed={ativo}
                  className={cn(
                    "rounded-xl border border-[var(--border-soft)] bg-[var(--bg-surface)] p-3 text-left transition hover:bg-[var(--bg-muted)]",
                    ativo && "ring-2 ring-[var(--brand-600)] ring-offset-1 ring-offset-[var(--bg-app)]",
                  )}
                >
                  <p className="text-xs font-medium text-[var(--text-muted)]">{c.label}</p>
                  <p className="mt-1 text-2xl font-bold tabular-nums text-[var(--text-strong)]">{formatInt(n)}</p>
                </button>
              );
            })}
          </div>

          <div className="overflow-x-auto rounded-xl border border-[var(--border-soft)] bg-[var(--bg-surface)] md:overflow-visible">
            <table className="w-full text-sm">
              <thead className="border-b border-[var(--border-soft)] bg-[var(--bg-muted)] text-left text-[11px] uppercase tracking-wide text-[var(--text-muted)]">
                <tr>
                  <th className="px-3 py-2 font-semibold">Rodada</th>
                  <th className="px-3 py-2 font-semibold">Gerada em</th>
                  <th className="px-3 py-2 font-semibold">Filtros</th>
                  <th className="px-3 py-2 text-right font-semibold">Carros</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2" aria-label="Ações" />
                </tr>
              </thead>
              <tbody>
                {visiveis.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-3 py-6 text-center text-[var(--text-muted)]">Nenhuma rodada com este status.</td>
                  </tr>
                )}
                {visiveis.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => router.push(passoDaRodada(r))}
                    className="cursor-pointer border-b border-[var(--border-soft)] last:border-0 hover:bg-[var(--bg-muted)]"
                  >
                    <td className="px-3 py-2.5 font-mono font-semibold text-[var(--text-strong)]"><Link href={passoDaRodada(r)} onClick={(e) => e.stopPropagation()} className="rounded hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-600)]">{rotuloRodada(r.numero)}</Link></td>
                    <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-[var(--text-body)]">{dataHoraCurta(r.criado_em)}</td>
                    <td className="max-w-[22rem] truncate px-3 py-2.5 text-[var(--text-body)]" title={resumoFiltros(r)}>{resumoFiltros(r)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{formatInt(r.total_itens)}</td>
                    <td className="px-3 py-2.5">
                      <div className="space-y-1">
                        <StatusRodadaBadge r={r} />
                        {r.status === "publicando" && r.decididos > 0 && (
                          <div className="h-1.5 w-32 overflow-hidden rounded-full bg-[var(--bg-muted)]" aria-hidden="true">
                            <div className="h-full bg-[var(--brand-600)]" style={{ width: `${(r.publicados / r.decididos) * 100}%` }} />
                          </div>
                        )}
                        {r.divergencias_abertas > 0 && (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400">
                            <AlertTriangle className="h-3.5 w-3.5" /> {r.divergencias_abertas} divergência{r.divergencias_abertas === 1 ? "" : "s"} sem explicação
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex items-center gap-2">
                        <AcaoPrincipal r={r} onBaixar={() => acaoBaixar(r)} />
                        <ExportDropdown
                          hideChevron
                          ariaLabel={`Mais ações da rodada ${rotuloRodada(r.numero)}`}
                          buttonClassName="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-muted)]"
                          trigger={<MoreHorizontal className="h-4 w-4" />}
                          items={[
                            { label: "Baixar de novo", description: "Mesmo arquivo da geração", onSelect: () => acaoBaixar(r) },
                            {
                              label: "Subir planilha desta rodada",
                              disabled: r.status === "cancelada",
                              onSelect: () => router.push(`/mesa/${r.numero}/upload`),
                            },
                            { label: "Publicar", disabled: r.decididos === 0, onSelect: () => router.push(`/mesa/${r.numero}/publicar`) },
                            { label: "Conferir com o Auto Avaliar", disabled: r.uploads === 0, onSelect: () => router.push(`/mesa/${r.numero}/conferencia`) },
                            r.pode_excluir
                              ? { label: "Excluir rodada", description: "Só enquanto aguarda planilha", separadorAntes: true, onSelect: () => acaoExcluir(r) }
                              : { label: "Cancelar rodada", description: "O histórico fica guardado", separadorAntes: true, disabled: r.status === "cancelada", onSelect: () => acaoCancelar(r) },
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function AcaoPrincipal({ r, onBaixar }: { r: RodadaResumo; onBaixar: () => void }) {
  const link = "inline-flex items-center gap-1 text-xs font-semibold text-[var(--brand-700)] hover:underline dark:text-[var(--brand-300)]";
  if (r.divergencias_abertas > 0) return <Link href={`/mesa/${r.numero}/conferencia`} className={link}>Ver divergências <ArrowRight className="h-3 w-3" /></Link>;
  switch (r.status) {
    case "aguardando_planilha":
      return (
        <button type="button" onClick={onBaixar} className={cn(BOTAO_SECUNDARIO, "px-2 py-1 text-xs")}>
          <Download className="h-3.5 w-3.5" /> Baixar de novo
        </button>
      );
    case "decidida":
      return <Link href={`/mesa/${r.numero}/publicar`} className={link}>Publicar <ArrowRight className="h-3 w-3" /></Link>;
    case "publicando":
      return <Link href={`/mesa/${r.numero}/publicar`} className={link}>Continuar <ArrowRight className="h-3 w-3" /></Link>;
    case "publicada":
      return <Link href={`/mesa/${r.numero}/conferencia`} className={link}>Conferir <ArrowRight className="h-3 w-3" /></Link>;
    case "conferida":
      return <Link href={`/mesa/${r.numero}/conferencia`} className={link}>Ver conferência <ArrowRight className="h-3 w-3" /></Link>;
    default:
      return null;
  }
}
