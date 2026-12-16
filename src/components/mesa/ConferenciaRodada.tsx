"use client";

/**
 * `/mesa/[rodada]/conferencia` (mockup §6, arquitetura §4.2): lê o
 * `VeiculosEmOferta.xls` do Auto Avaliar com o MESMO parser da importação,
 * compara com as decisões vigentes ao centavo, grava a conferência
 * (idempotente por sha256 + rodada) e deixa explicar cada divergência.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useDropzone } from "react-dropzone";
import { AlertTriangle, CheckCircle2, ChevronRight, Circle, Loader2, MessageSquare, SearchX, UploadCloud } from "lucide-react";
import { showErrorToast, showSuccessToast } from "@/components/ui/Toast";
import { cn } from "@/lib/utils";
import { sha256Hex } from "@/lib/mesa/arquivo";
import { conferirMesa, STATUS_DIVERGENCIA, type StatusConferenciaMesa } from "@/lib/mesa/conferir";
import { carregarConferencia, explicarDivergencia, registrarConferencia, type ConferenciaGravada } from "@/lib/mesa/queries";
import { centavos, rotuloRodada, type ItemRodada } from "@/lib/mesa/tipos";
import { LIMITES_MESA } from "@/lib/mesa/limites";
import { BOTAO_PRIMARIO, BOTAO_SECUNDARIO, CabecalhoPasso, Carregando, dataHoraCurta, FaixaErro, reaisTela } from "@/components/mesa/comum";
import { useRodada, type DadosRodada } from "@/components/mesa/useRodada";

type ItemConf = ConferenciaGravada["itens"][number];

const MOTIVOS_RAPIDOS = [
  "Negociado direto com o comprador",
  "Diretor ajustou no portal",
  "Carro saiu do Auto Avaliar (vendido/retirado)",
  "Erro de digitação no portal: corrigido",
];

type Grupo = "divergem" | "ok" | "nao_achado" | "sem_decisao";

function grupoDe(s: StatusConferenciaMesa): Grupo {
  if (s === "ok") return "ok";
  if (s === "sem_decisao") return "sem_decisao";
  if (s === "nao_esta_no_aa") return "nao_achado";
  return "divergem";
}

const ROTULO_STATUS: Record<StatusConferenciaMesa, string> = {
  ok: "Bate",
  divergente: "Valor diferente",
  nao_esta_no_aa: "Marcado \"Já subi\", mas não está no Auto Avaliar",
  no_aa_sem_ja_subi: "Está no Auto Avaliar, mas ninguém marcou \"Já subi\"",
  sem_decisao: "Sem decisão da mesa",
};

export function ConferenciaRodada({ numero }: { numero: number | null }) {
  const { estado, recarregar } = useRodada(numero);
  if (estado.fase === "carregando") return <Carregando texto="Carregando a rodada…" />;
  if (estado.fase === "erro") return <FaixaErro mensagem={`Não consegui carregar a rodada. (${estado.mensagem})`} onTentar={() => void recarregar()} />;
  if (estado.fase === "nao_existe") return <FaixaErro mensagem="Rodada não encontrada." />;
  return <ConferenciaCarregada dados={estado.dados} onGravada={() => void recarregar()} />;
}

function ConferenciaCarregada({ dados, onGravada }: { dados: DadosRodada; onGravada: () => void }) {
  const r = dados.resumo;
  const [conf, setConf] = useState<ConferenciaGravada | null | "carregando" | "erro">(r.ultima_conferencia_id ? "carregando" : null);
  const [lendo, setLendo] = useState<string | null>(null);
  const [erroArquivo, setErroArquivo] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<Grupo | "todos">("divergem");
  const [okAbertos, setOkAbertos] = useState(false);

  const carregar = useCallback(async () => {
    if (!r.ultima_conferencia_id) return setConf(null);
    setConf("carregando");
    try {
      setConf(await carregarConferencia(r.ultima_conferencia_id));
    } catch {
      setConf("erro");
    }
  }, [r.ultima_conferencia_id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial async via Supabase (mesmo padrão do RepassesLista)
    void carregar();
  }, [carregar]);

  async function processar(file: File) {
    setErroArquivo(null);
    if (!/\.xlsx?$/i.test(file.name)) return setErroArquivo("Escolha o VeiculosEmOferta.xls baixado do Auto Avaliar.");
    if (file.size > LIMITES_MESA.arquivoMaxBytes) return setErroArquivo("Arquivo grande demais para ser o VeiculosEmOferta.");
    setLendo(file.name);
    try {
      const buf = await file.arrayBuffer();
      const { mensagemErroArquivo, parseAutoAvaliarOfertasXls } = await import("@/lib/parsers/auto-avaliar-ofertas-xls");
      const parse = parseAutoAvaliarOfertasXls(buf, file.name);
      if (!parse.ok) {
        setErroArquivo(mensagemErroArquivo(parse.erro));
        return;
      }
      const res = conferirMesa(parse.linhas, dados.itens, dados.vigentes);
      if (res.resumo.linhas_aa_casadas === 0 && res.itens.every((i) => i.status === "sem_decisao")) {
        setErroArquivo(`Nenhum carro da ${rotuloRodada(r.numero)} apareceu neste arquivo nem tem decisão: é o arquivo certo?`);
        return;
      }
      const gravada = await registrarConferencia({
        rodada_id: r.id,
        arquivo_nome: file.name,
        arquivo_sha256: await sha256Hex(buf),
        linhas_arquivo: parse.meta.total_linhas,
        resumo: res.resumo,
        itens: res.itens,
      });
      showSuccessToast(gravada.ja_registrada ? "Este arquivo já tinha sido conferido nesta rodada" : `Conferência gravada · ${res.resumo.divergente + res.resumo.nao_esta_no_aa + res.resumo.no_aa_sem_ja_subi} divergência(s)`);
      setFiltro("divergem");
      onGravada();
    } catch (e) {
      setErroArquivo(e instanceof Error ? e.message : "Não consegui conferir o arquivo.");
    } finally {
      setLendo(null);
    }
  }

  const { getRootProps, getInputProps, isDragActive, open } = useDropzone({
    onDrop: (a) => {
      if (a[0]) void processar(a[0]);
    },
    maxFiles: 1,
    noClick: true,
    disabled: lendo != null || r.status === "cancelada",
  });

  const dropzone = (
    <div
      {...getRootProps()}
      className={cn(
        "rounded-xl border-2 border-dashed p-6 text-center transition",
        isDragActive ? "border-[var(--brand-600)] bg-[var(--brand-50)] dark:bg-[var(--brand-900)]/20" : "border-[var(--border-base)] bg-[var(--bg-surface)]",
      )}
    >
      <input {...getInputProps()} aria-label="VeiculosEmOferta.xls do Auto Avaliar" />
      {lendo ? (
        <p className="flex items-center justify-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> Conferindo {lendo}…</p>
      ) : (
        <p className="text-sm text-[var(--text-strong)]">
          <UploadCloud className="mr-1 inline h-5 w-5 text-[var(--text-subtle)]" /> Arraste o <strong>VeiculosEmOferta.xls</strong> do Auto Avaliar ou{" "}
          <button type="button" onClick={open} className={cn(BOTAO_SECUNDARIO, "ml-1 px-3 py-1")}>Escolher arquivo</button>
        </p>
      )}
      {erroArquivo && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">{erroArquivo}</p>}
    </div>
  );

  if (r.status === "cancelada") {
    return (
      <div className="space-y-4">
        <CabecalhoPasso r={r} />
        <FaixaErro mensagem="Esta rodada foi cancelada." />
      </div>
    );
  }

  if (conf === "carregando") return <Carregando texto="Carregando a última conferência…" />;
  if (conf === "erro") return <FaixaErro mensagem="Não consegui carregar a última conferência." onTentar={() => void carregar()} />;

  if (conf == null) {
    return (
      <div className="space-y-4">
        <CabecalhoPasso r={r} />
        <p className="text-sm text-[var(--text-body)]">
          Ainda não conferida. Baixe o VeiculosEmOferta no Auto Avaliar depois de subir os carros e solte aqui.
          {r.publicados === 0 && <> Nenhum carro foi marcado &quot;Já subi&quot; ainda: <Link href={`/mesa/${r.numero}/publicar`} className="underline">publicar</Link>.</>}
        </p>
        {dropzone}
      </div>
    );
  }

  const itensPorId = new Map(dados.itens.map((i) => [i.id, i]));
  const n: Record<Grupo, number> = { divergem: 0, ok: 0, nao_achado: 0, sem_decisao: 0 };
  for (const i of conf.itens) n[grupoDe(i.status)]++;
  const abertas = conf.itens.filter((i) => STATUS_DIVERGENCIA.has(i.status) && !i.explicacao).length;

  const visiveis = conf.itens
    .filter((i) => filtro === "todos" || grupoDe(i.status) === filtro)
    .sort((a, b) => (itensPorId.get(a.item_id)?.ordem ?? 0) - (itensPorId.get(b.item_id)?.ordem ?? 0));
  const okColapsados = filtro === "todos" && !okAbertos;
  const linhas = okColapsados ? visiveis.filter((i) => i.status !== "ok") : visiveis;

  const cards: { key: Grupo; label: string; tom: string; icone: React.ReactNode }[] = [
    { key: "ok", label: "Batem", tom: "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200", icone: <CheckCircle2 className="h-4 w-4" /> },
    { key: "divergem", label: "Divergem", tom: "border-red-300 bg-red-50 text-red-900 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200", icone: <AlertTriangle className="h-4 w-4" /> },
    { key: "nao_achado", label: "Não achado no Auto Avaliar", tom: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200", icone: <SearchX className="h-4 w-4" /> },
    { key: "sem_decisao", label: "Sem decisão", tom: "border-[var(--border-soft)] bg-[var(--bg-muted)] text-[var(--text-strong)]", icone: <Circle className="h-4 w-4" /> },
  ];

  return (
    <div className="space-y-4">
      <CabecalhoPasso r={r} />
      <p className="text-sm text-[var(--text-body)]">
        Última conferência: <strong>{conf.arquivo_nome ?? "arquivo"}</strong> em {dataHoraCurta(conf.criado_em)}
        {abertas > 0 ? <> · <span className="font-semibold text-red-700 dark:text-red-400">{abertas} divergência{abertas === 1 ? "" : "s"} sem explicação</span></> : null}
      </p>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {cards.map((c) => (
          <button
            key={c.key}
            type="button"
            onClick={() => setFiltro(filtro === c.key ? "todos" : c.key)}
            aria-pressed={filtro === c.key}
            className={cn("rounded-xl border p-3 text-left", c.tom, filtro === c.key && "ring-2 ring-[var(--brand-600)] ring-offset-1 ring-offset-[var(--bg-app)]")}
          >
            <span className="flex items-center gap-2 text-xs font-medium">{c.icone} {c.label}</span>
            <span className="mt-1 block text-2xl font-bold tabular-nums">{n[c.key]}</span>
          </button>
        ))}
      </div>

      {n.divergem + n.nao_achado === 0 ? (
        <p className="flex items-center gap-2 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200">
          <CheckCircle2 className="h-4 w-4" /> Tudo bate: o que está no Auto Avaliar é o que a mesa decidiu.
        </p>
      ) : null}

      <div className="overflow-x-auto rounded-xl border border-[var(--border-soft)] bg-[var(--bg-surface)]">
        <table className="w-full text-sm">
          <thead className="border-b border-[var(--border-soft)] bg-[var(--bg-muted)] text-left text-[11px] uppercase tracking-wide text-[var(--text-muted)]">
            <tr>
              <th className="px-3 py-2 font-semibold">Placa</th>
              <th className="px-3 py-2 font-semibold">Modelo</th>
              <th className="px-3 py-2 font-semibold">O que difere</th>
              <th className="px-3 py-2 font-semibold">Explicação</th>
            </tr>
          </thead>
          <tbody>
            {linhas.length === 0 && (
              <tr><td colSpan={4} className="px-3 py-6 text-center text-[var(--text-muted)]">Nenhum carro neste grupo.</td></tr>
            )}
            {linhas.map((i) => (
              <LinhaConferencia key={i.id} i={i} item={itensPorId.get(i.item_id) ?? null} dados={dados} onExplicada={() => void carregar()} />
            ))}
            {okColapsados && n.ok > 0 && (
              <tr>
                <td colSpan={4} className="px-3 py-2">
                  <button type="button" onClick={() => setOkAbertos(true)} className="inline-flex items-center gap-1 text-xs font-medium text-[var(--text-body)]">
                    <ChevronRight className="h-3.5 w-3.5" /> {n.ok} carro{n.ok === 1 ? "" : "s"} que batem
                  </button>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div>
        <p className="mb-2 text-xs text-[var(--text-muted)]">Conferir de novo com um arquivo mais novo:</p>
        {dropzone}
      </div>
    </div>
  );
}

function mesmoValor(a: number | null, b: number | null): boolean {
  return a == null || b == null ? a === b : centavos(a) === centavos(b);
}

function diferenca(decidido: number | null, aa: number | null): string {
  if (decidido == null || aa == null) return "";
  const d = (centavos(aa) - centavos(decidido)) / 100;
  return d === 0 ? "" : ` (${d > 0 ? "+" : "−"}${reaisTela(Math.abs(d))})`;
}

function LinhaConferencia({ i, item, dados, onExplicada }: { i: ItemConf; item: ItemRodada | null; dados: DadosRodada; onExplicada: () => void }) {
  const [aberto, setAberto] = useState(false);
  const [texto, setTexto] = useState(i.explicacao ?? "");
  const [salvando, setSalvando] = useState(false);
  // A decisão conferida pode não ser mais a vigente; mostramos a vigente como referência.
  const d = dados.vigentes.get(i.item_id) ?? null;
  const divergente = STATUS_DIVERGENCIA.has(i.status);

  let detalhe: React.ReactNode = ROTULO_STATUS[i.status];
  if (i.status === "divergente" && d) {
    const partes: string[] = [];
    if (!mesmoValor(d.valor_minimo, i.aa_valor_minimo)) partes.push(`Mínimo: mesa ${reaisTela(d.valor_minimo)} × Auto Avaliar ${reaisTela(i.aa_valor_minimo)}${diferenca(d.valor_minimo, i.aa_valor_minimo)}`);
    if (!mesmoValor(d.valor_compre_por, i.aa_valor_compre_por)) partes.push(`Compre por: mesa ${reaisTela(d.valor_compre_por)} × Auto Avaliar ${reaisTela(i.aa_valor_compre_por)}${diferenca(d.valor_compre_por, i.aa_valor_compre_por)}`);
    detalhe = (
      <ul className="space-y-0.5">
        {(partes.length ? partes : [ROTULO_STATUS.divergente]).map((p) => <li key={p}>{p}</li>)}
      </ul>
    );
  }

  async function salvar(valor: string | null) {
    setSalvando(true);
    try {
      await explicarDivergencia(i.id, valor && valor.trim() ? valor.trim().slice(0, LIMITES_MESA.observacaoMaxChars) : null);
      setAberto(false);
      onExplicada();
    } catch (e) {
      showErrorToast(e instanceof Error ? e.message : "Não salvou a explicação");
    } finally {
      setSalvando(false);
    }
  }

  return (
    <tr className="border-b border-[var(--border-soft)] align-top last:border-0">
      <td className="whitespace-nowrap px-3 py-2 font-mono text-xs font-semibold text-[var(--text-strong)]">{item?.placa ?? "—"}</td>
      <td className="max-w-[14rem] truncate px-3 py-2 text-xs text-[var(--text-body)]">{item?.modelo ?? "—"}</td>
      <td className={cn("px-3 py-2 text-xs", divergente ? "text-red-800 dark:text-red-300" : "text-[var(--text-body)]")}>{detalhe}</td>
      <td className="px-3 py-2 text-xs">
        {!divergente ? null : aberto ? (
          <div className="w-72 space-y-1.5">
            <div className="flex flex-wrap gap-1">
              {MOTIVOS_RAPIDOS.map((m) => (
                <button key={m} type="button" disabled={salvando} onClick={() => void salvar(m)} className="rounded-full border border-[var(--border-base)] px-2 py-0.5 text-[11px] hover:bg-[var(--bg-muted)]">{m}</button>
              ))}
            </div>
            <textarea value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={LIMITES_MESA.observacaoMaxChars} rows={2} aria-label={`Explicação da divergência de ${item?.placa ?? ""}`} className="w-full rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] p-1.5 text-xs" />
            <div className="flex gap-2">
              <button type="button" disabled={salvando} onClick={() => void salvar(texto)} className={cn(BOTAO_PRIMARIO, "px-2 py-1 text-xs")}>
                {salvando && <Loader2 className="h-3 w-3 animate-spin motion-reduce:animate-none" />} Salvar
              </button>
              <button type="button" onClick={() => setAberto(false)} className="text-xs underline">Cancelar</button>
            </div>
          </div>
        ) : i.explicacao ? (
          <button type="button" onClick={() => setAberto(true)} className="text-left text-[var(--text-body)]" title={i.explicado_em ? `em ${dataHoraCurta(i.explicado_em)}` : undefined}>
            <MessageSquare className="mr-1 inline h-3.5 w-3.5" /> {i.explicacao}
          </button>
        ) : (
          <button type="button" onClick={() => setAberto(true)} className="font-medium text-[var(--brand-700)] underline dark:text-[var(--brand-300)]">Explicar</button>
        )}
      </td>
    </tr>
  );
}
