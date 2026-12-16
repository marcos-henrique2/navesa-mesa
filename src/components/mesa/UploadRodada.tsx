"use client";

/**
 * `/mesa/[rodada]/upload` (mockup §4, arquitetura §3): lê o Excel no client,
 * casa ID → placa → chassi, valida, deixa corrigir na linha e grava tudo de
 * uma vez em `mesa_aplicar_decisoes` com chave de idempotência. Também é a
 * entrada manual ("Digitar os valores aqui"), com as MESMAS validações.
 */

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useDropzone } from "react-dropzone";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronRight,
  Circle,
  FileSpreadsheet,
  Keyboard,
  Loader2,
  Pencil,
  RotateCcw,
  UploadCloud,
} from "lucide-react";
import { showErrorToast, showInfoToast, showSuccessToast } from "@/components/ui/Toast";
import { cn } from "@/lib/utils";
import { retirarArquivoPendente, sha256Hex } from "@/lib/mesa/arquivo";
import { valorParaCopia } from "@/lib/mesa/copiar";
import { LIMITES_MESA } from "@/lib/mesa/limites";
import {
  casarLinhas,
  checarArquivoMesa,
  lerArquivoMesa,
  lerValorCelula,
  mensagemErroArquivoMesa,
  type LinhaArquivo,
  type LinhaCasada,
  type MarcaRodada,
  type ValorLido,
} from "@/lib/mesa/parser-upload";
import { aplicarDecisoes, contextoAtual, listarRodadas, ultimoUpload, type UltimoUpload } from "@/lib/mesa/queries";
import { rotuloRodada, type DecisaoVigente, type ItemRodada } from "@/lib/mesa/tipos";
import {
  agruparPorItem,
  duplicadasIguais,
  montarDecisoesPayload,
  resumirValidacao,
  validarDecisao,
  type ContextoAtual,
  type DecisaoParaGravar,
  type NivelLinha,
  type ResultadoValidacao,
} from "@/lib/mesa/validar";
import { BOTAO_PRIMARIO, BOTAO_SECUNDARIO, CabecalhoPasso, Carregando, dataHoraCurta, FaixaErro, reaisTela } from "@/components/mesa/comum";
import { useRodada, type DadosRodada } from "@/components/mesa/useRodada";

type LinhaEdit = {
  item: ItemRodada;
  minimoTxt: string;
  compreTxt: string;
  obsTxt: string;
  /** Como veio do arquivo (tooltip do "editado aqui"). */
  original: { minimo: string; compre: string; obs: string };
  excluida: boolean;
  duplicado: { linhas: number[]; iguais: boolean; alternativas: LinhaArquivo[] } | null;
  conflitoIdPlaca: boolean;
  /** "Placa (conferência)" da linha; undefined = coluna ausente/manual (sem checagem). */
  placaConferencia: string | null | undefined;
};

type InfoArquivo = {
  nome: string;
  bytes: number;
  sha256: string;
  lidoEm: string;
  marca: MarcaRodada | null;
  temObservacao: boolean;
  casamento: { por_id: number; por_placa: number; por_chassi: number };
  foraDaRodada: LinhaArquivo[];
  foraDoArquivo: number;
};

type ErroArquivo = { mensagem: string; outraRodada?: number | null; abas?: { file: File; nomes: string[] } };

const ORDEM_NIVEL: Record<NivelLinha, number> = { bloqueio: 0, aviso: 1, sem_decisao: 2, ok: 3 };

function txt(v: ValorLido): string {
  if (v.tipo === "ok") return valorParaCopia(v.valor);
  if (v.tipo === "negativo") return valorParaCopia(v.valor);
  if (v.tipo === "ilegivel") return v.bruto;
  return "";
}

function txtNum(n: number | null): string {
  return n == null ? "" : valorParaCopia(n);
}

function editada(l: LinhaEdit): boolean {
  return l.minimoTxt !== l.original.minimo || l.compreTxt !== l.original.compre || l.obsTxt !== l.original.obs;
}

export function UploadRodada({ numero }: { numero: number | null }) {
  const { estado } = useRodada(numero);
  if (estado.fase === "carregando") return <Carregando texto="Carregando a rodada…" />;
  if (estado.fase === "erro") return <FaixaErro mensagem={`Não consegui carregar a rodada. (${estado.mensagem})`} onTentar={() => window.location.reload()} />;
  if (estado.fase === "nao_existe") return <FaixaErro mensagem="Rodada não encontrada." />;
  return <UploadCarregado dados={estado.dados} />;
}

function UploadCarregado({ dados }: { dados: DadosRodada }) {
  const router = useRouter();
  const r = dados.resumo;
  const [modo, setModo] = useState<"escolher" | "lendo" | "resumo">("escolher");
  const [origem, setOrigem] = useState<"xlsx" | "manual">("xlsx");
  const [erroArquivo, setErroArquivo] = useState<ErroArquivo | null>(null);
  const [nomeLendo, setNomeLendo] = useState<string | null>(null);
  const [arquivo, setArquivo] = useState<InfoArquivo | null>(null);
  const [linhas, setLinhas] = useState<LinhaEdit[]>([]);
  const [ordem, setOrdem] = useState<number[]>([]);
  const [contexto, setContexto] = useState<Map<string, ContextoAtual> | null>(null);
  const [contextoFalhou, setContextoFalhou] = useState(false);
  const [ultimo, setUltimo] = useState<UltimoUpload | null>(null);
  const [ciente, setCiente] = useState(false);
  const [chave, setChave] = useState<string>("");
  const [gravando, setGravando] = useState(false);
  const [filtro, setFiltro] = useState<NivelLinha | "todos">("todos");
  const [problemasAbertos, setProblemasAbertos] = useState(true);

  const cancelada = r.status === "cancelada";

  useEffect(() => {
    ultimoUpload(r.id).then(setUltimo).catch(() => setUltimo(null));
  }, [r.id]);

  const carregarContexto = useCallback(async () => {
    try {
      setContexto(await contextoAtual(dados.itens.map((i) => i.chassi), r.numero));
      setContextoFalhou(false);
    } catch {
      setContexto(null);
      setContextoFalhou(true);
    }
  }, [dados.itens, r.numero]);

  const validar = useCallback(
    (l: LinhaEdit): ResultadoValidacao =>
      validarDecisao({
        item: l.item,
        minimo: lerValorCelula(l.minimoTxt),
        compre: lerValorCelula(l.compreTxt),
        observacao: l.obsTxt,
        vigente: dados.vigentes.get(l.item.id) ?? null,
        contexto: contexto?.get(l.item.chassi.toUpperCase()) ?? null,
        duplicado: l.duplicado ? { linhas: l.duplicado.linhas, iguais: l.duplicado.iguais } : null,
        conflitoIdPlaca: l.conflitoIdPlaca,
        // Valor redigitado aqui não veio da linha embaralhada: a conferência não se aplica.
        placaConferencia: l.minimoTxt !== l.original.minimo || l.compreTxt !== l.original.compre ? undefined : l.placaConferencia,
      }),
    [contexto, dados.vigentes],
  );

  const resultados = useMemo(() => new Map(linhas.map((l) => [l.item.id, validar(l)])), [linhas, validar]);

  const reordenar = useCallback(
    (ls: LinhaEdit[]) => {
      const res = new Map(ls.map((l) => [l.item.id, validar(l)]));
      setOrdem(
        [...ls]
          .sort((a, b) => ORDEM_NIVEL[res.get(a.item.id)!.nivel] - ORDEM_NIVEL[res.get(b.item.id)!.nivel] || a.item.ordem - b.item.ordem)
          .map((l) => l.item.id),
      );
    },
    [validar],
  );

  // Contexto chega depois do resumo montado: reordena uma vez.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reordena quando o contexto async chega
    if (modo === "resumo") reordenar(linhas);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contexto]);

  function iniciarResumo(ls: LinhaEdit[], info: InfoArquivo | null, o: "xlsx" | "manual") {
    setLinhas(ls);
    reordenar(ls);
    setArquivo(info);
    setOrigem(o);
    setCiente(false);
    setFiltro("todos");
    setChave(crypto.randomUUID());
    setModo("resumo");
    void carregarContexto();
  }

  const processarArquivo = useCallback(
    async (file: File, aba?: string) => {
      setErroArquivo(null);
      const fmt = checarArquivoMesa(file.name, file.size);
      if (fmt) {
        setErroArquivo({ mensagem: mensagemErroArquivoMesa(fmt) });
        return;
      }
      setModo("lendo");
      setNomeLendo(file.name);
      try {
        const buf = await file.arrayBuffer();
        const [lido, sha] = await Promise.all([lerArquivoMesa(buf, { aba }), sha256Hex(buf)]);
        if (!lido.ok) {
          setErroArquivo({
            mensagem: mensagemErroArquivoMesa(lido.erro),
            abas: lido.erro.codigo === "VARIAS_ABAS" ? { file, nomes: lido.erro.abas } : undefined,
          });
          setModo("escolher");
          return;
        }
        const m = lido.marca;
        const outra = m != null && (m.rodadaId ? m.rodadaId !== r.id : m.numero != null && m.numero !== r.numero);
        if (outra) {
          let n = m.numero;
          if (n == null && m.rodadaId) n = (await listarRodadas()).find((x) => x.id === m.rodadaId)?.numero ?? null;
          setErroArquivo({
            mensagem: `Este Excel é da rodada ${n != null ? rotuloRodada(n) : "de outra rodada"}, não da ${rotuloRodada(r.numero)}.`,
            outraRodada: n,
          });
          setModo("escolher");
          return;
        }

        const casamento = casarLinhas(lido.linhas, dados.itens);
        const grupos = agruparPorItem(casamento.casadas);
        const ls: LinhaEdit[] = [];
        for (const item of dados.itens) {
          const g: LinhaCasada[] | undefined = grupos.get(item.id);
          if (!g) continue;
          const primeira = g[0];
          const dup = g.length > 1 ? { linhas: g.map((x) => x.linha), iguais: duplicadasIguais(g), alternativas: g } : null;
          const original = { minimo: txt(primeira.minimo), compre: txt(primeira.compre), obs: primeira.observacao ?? "" };
          ls.push({
            item,
            minimoTxt: original.minimo,
            compreTxt: original.compre,
            obsTxt: original.obs,
            original,
            excluida: false,
            duplicado: dup,
            conflitoIdPlaca: g.some((x) => x.conflitoIdPlaca),
            placaConferencia: lido.temPlacaConferencia ? primeira.placaConferencia : undefined,
          });
        }
        iniciarResumo(
          ls,
          {
            nome: file.name,
            bytes: file.size,
            sha256: sha,
            lidoEm: new Date().toISOString(),
            marca: m,
            temObservacao: lido.temObservacao,
            casamento: casamento.contagem,
            foraDaRodada: casamento.foraDaRodada,
            foraDoArquivo: dados.itens.length - grupos.size,
          },
          "xlsx",
        );
      } catch (e) {
        setErroArquivo({ mensagem: `Não consegui ler o arquivo. (${e instanceof Error ? e.message : "erro"})` });
        setModo("escolher");
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dados.itens, r.id, r.numero],
  );

  // Arquivo escolhido em /mesa ("Subir planilha preenchida").
  useEffect(() => {
    const f = retirarArquivoPendente(r.numero);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- arquivo entregue por /mesa: processa uma vez ao montar
    if (f) void processarArquivo(f);
  }, [processarArquivo, r.numero]);

  function digitarManual() {
    setErroArquivo(null);
    const ls: LinhaEdit[] = dados.itens.map((item) => {
      const v: DecisaoVigente | undefined = dados.vigentes.get(item.id);
      const original = { minimo: txtNum(v?.valor_minimo ?? null), compre: txtNum(v?.valor_compre_por ?? null), obs: v?.observacao ?? "" };
      return { item, minimoTxt: original.minimo, compreTxt: original.compre, obsTxt: original.obs, original, excluida: false, duplicado: null, conflitoIdPlaca: false, placaConferencia: undefined };
    });
    iniciarResumo(ls, null, "manual");
  }

  const { getRootProps, getInputProps, isDragActive, open } = useDropzone({
    onDrop: (aceitos) => {
      if (aceitos[0]) void processarArquivo(aceitos[0]);
    },
    maxFiles: 1,
    noClick: true,
    disabled: modo === "lendo" || cancelada,
  });

  function atualizar(id: number, patch: Partial<LinhaEdit>) {
    setLinhas((prev) => prev.map((l) => (l.item.id === id ? { ...l, ...patch } : l)));
    // Conteúdo mudou → envio novo. Sem isso, uma falha de rede que gravou no
    // servidor faria a 2ª tentativa (já editada) voltar "já aplicado" com os valores velhos.
    setChave(crypto.randomUUID());
  }

  const paraGravar: DecisaoParaGravar[] = linhas.map((l) => {
    const ctx = contexto?.get(l.item.chassi.toUpperCase());
    return {
      itemId: l.item.id,
      resultado: resultados.get(l.item.id)!,
      origem: origem === "manual" || editada(l) ? "manual" : "xlsx",
      excluida: l.excluida,
      custoAtual: ctx?.noEstoque ? ctx.custoAtual : null,
    };
  });
  const resumo = resumirValidacao(paraGravar);
  const temVigentes = [...dados.vigentes.values()].some((v) => v.valor_minimo != null || v.valor_compre_por != null);
  const voltamParaFaltam = paraGravar.filter((p) => !p.excluida && p.resultado.mudouValor && dados.vigentes.get(p.itemId)?.publicado_em).length;
  const mesmoArquivo = arquivo != null && ultimo?.arquivo_sha256 === arquivo.sha256;
  const precisaCiente = origem === "xlsx" && arquivo != null && arquivo.marca == null;
  const podeConfirmar = !gravando && !cancelada && resumo.bloqueios === 0 && (!precisaCiente || ciente);
  const substitui = temVigentes && resumo.alterados > 0;

  async function confirmar() {
    if (!podeConfirmar) return;
    setGravando(true);
    try {
      const decisoes = montarDecisoesPayload(paraGravar);
      const res = await aplicarDecisoes({
        rodada_id: r.id,
        chave_idempotencia: chave,
        origem,
        arquivo_nome: arquivo?.nome ?? null,
        arquivo_sha256: arquivo?.sha256 ?? null,
        arquivo_bytes: arquivo?.bytes ?? null,
        rodada_no_arquivo: arquivo?.marca?.rodadaId ?? null,
        casamento: arquivo?.casamento ?? { por_id: 0, por_placa: 0, por_chassi: 0 },
        limites: { ...LIMITES_MESA },
        resumo: {
          ok: resumo.ok,
          avisos: resumo.avisos,
          bloqueios: resumo.bloqueios,
          sem_decisao: resumo.sem_decisao,
          excluidos: resumo.excluidos,
          fora_da_rodada: arquivo?.foraDaRodada.length ?? 0,
          fora_do_arquivo: arquivo?.foraDoArquivo ?? 0,
        },
        decisoes,
      });
      if (res.ja_aplicado) {
        showInfoToast(
          `Este envio já tinha sido gravado na ${rotuloRodada(r.numero)} (provavelmente na tentativa anterior). Nada foi gravado em dobro.`,
          { duracaoMs: 8000 },
        );
        router.push(`/mesa/${r.numero}/publicar`);
        return;
      }
      showSuccessToast(
        res.alteradas === 0
          ? `Nada mudou na ${rotuloRodada(r.numero)} (upload registrado)`
          : `Decisões da ${rotuloRodada(r.numero)} gravadas · ${res.alteradas} carro${res.alteradas === 1 ? "" : "s"}`,
      );
      router.push(`/mesa/${r.numero}/publicar`);
    } catch (e) {
      showErrorToast(e instanceof Error ? e.message : "Não consegui gravar as decisões", { duracaoMs: 8000 });
      setGravando(false);
    }
  }

  const visiveis = ordem
    .map((id) => linhas.find((l) => l.item.id === id)!)
    .filter((l) => filtro === "todos" || (!l.excluida && resultados.get(l.item.id)!.nivel === filtro));

  // Enter no input pula para o próximo campo (Mínimo → Compre por → próxima linha).
  const tabelaRef = useRef<HTMLTableElement | null>(null);
  function enterPulaCampo(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const campos = Array.from(tabelaRef.current?.querySelectorAll<HTMLInputElement>("input[data-nav]") ?? []);
    const i = campos.indexOf(e.currentTarget);
    campos[i + 1]?.focus();
  }

  // ─── Render ──────────────────────────────────────────────────────────────

  if (modo !== "resumo") {
    return (
      <div className="space-y-4">
        <CabecalhoPasso r={r} />
        {cancelada && <FaixaErro mensagem="Esta rodada foi cancelada e não recebe decisões." />}
        {erroArquivo && (
          <div role="alert" className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200">
            <p className="flex items-start gap-2">
              <Ban className="mt-0.5 h-4 w-4 shrink-0" /> {erroArquivo.mensagem}
            </p>
            <div className="mt-2 flex gap-3 pl-6">
              {erroArquivo.abas?.nomes.map((nome) => (
                <button
                  key={nome}
                  type="button"
                  onClick={() => void processarArquivo(erroArquivo.abas!.file, nome)}
                  className="font-semibold underline"
                >
                  Usar a aba &quot;{nome}&quot;
                </button>
              ))}
              {erroArquivo.outraRodada != null && (
                <Link href={`/mesa/${erroArquivo.outraRodada}/upload`} className="font-semibold underline">
                  Abrir {rotuloRodada(erroArquivo.outraRodada)}
                </Link>
              )}
              <button type="button" onClick={open} className="font-semibold underline">Escolher outro</button>
            </div>
          </div>
        )}
        <div
          {...getRootProps()}
          className={cn(
            "rounded-xl border-2 border-dashed p-10 text-center transition",
            isDragActive ? "border-[var(--brand-600)] bg-[var(--brand-50)] dark:bg-[var(--brand-900)]/20" : "border-[var(--border-base)] bg-[var(--bg-surface)]",
            (modo === "lendo" || cancelada) && "opacity-60",
          )}
        >
          <input {...getInputProps()} aria-label="Arquivo Excel preenchido" />
          {modo === "lendo" ? (
            <p className="flex items-center justify-center gap-2 text-sm font-medium text-[var(--text-strong)]">
              <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" /> Lendo {nomeLendo}…
            </p>
          ) : (
            <>
              <UploadCloud className="mx-auto h-10 w-10 text-[var(--text-subtle)]" />
              <p className="mt-3 text-sm text-[var(--text-strong)]">
                Arraste o Excel preenchido aqui ou{" "}
                <button type="button" onClick={open} disabled={cancelada} className={cn(BOTAO_PRIMARIO, "ml-1 px-3 py-1.5")}>Escolher arquivo</button>
              </p>
              <p className="mt-2 text-xs text-[var(--text-muted)]">Só .xlsx. O arquivo tem que ser desta rodada ({rotuloRodada(r.numero)}).</p>
            </>
          )}
        </div>
        <p className="text-sm text-[var(--text-body)]">
          Excel não voltou ou veio quebrado?{" "}
          <button type="button" onClick={digitarManual} disabled={cancelada || modo === "lendo"} className={cn(BOTAO_SECUNDARIO, "ml-1")}>
            <Keyboard className="h-4 w-4" /> Digitar os valores aqui
          </button>
        </p>
        <p className="text-xs text-[var(--text-muted)]">A digitação abre a mesma tabela, com as mesmas validações, já preenchida com as decisões atuais.</p>
      </div>
    );
  }

  const cards: { key: NivelLinha; label: string; n: number; tom: string; icone: React.ReactNode }[] = [
    { key: "ok", label: "OK", n: resumo.ok, tom: "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200", icone: <CheckCircle2 className="h-4 w-4" /> },
    { key: "aviso", label: "Avisos", n: resumo.avisos, tom: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200", icone: <AlertTriangle className="h-4 w-4" /> },
    { key: "bloqueio", label: "Bloqueios", n: resumo.bloqueios, tom: "border-red-300 bg-red-50 text-red-900 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200", icone: <Ban className="h-4 w-4" /> },
    { key: "sem_decisao", label: "Sem decisão", n: resumo.sem_decisao, tom: "border-[var(--border-soft)] bg-[var(--bg-muted)] text-[var(--text-strong)]", icone: <Circle className="h-4 w-4" /> },
  ];

  return (
    <div className="space-y-4 pb-24">
      <CabecalhoPasso
        r={r}
        acao={
          <button type="button" onClick={() => setModo("escolher")} disabled={gravando} className={BOTAO_SECUNDARIO}>
            <RotateCcw className="h-4 w-4" /> {origem === "manual" ? "Voltar" : "Trocar arquivo"}
          </button>
        }
      />
      <p className="text-sm text-[var(--text-body)]">
        {arquivo ? (
          <>
            <FileSpreadsheet className="mr-1 inline h-4 w-4" />
            <strong>{arquivo.nome}</strong> (lido às {dataHoraCurta(arquivo.lidoEm).slice(6)}) · casados: {arquivo.casamento.por_id} por ID, {arquivo.casamento.por_placa} por placa, {arquivo.casamento.por_chassi} por chassi
            {" · "}alterados × vigente: {resumo.alterados} · inalterados: {resumo.inalterados}
          </>
        ) : (
          <>
            <Keyboard className="mr-1 inline h-4 w-4" /> Digitação manual · alterados × vigente: {resumo.alterados}
          </>
        )}
      </p>

      {mesmoArquivo && ultimo && (
        <p className="rounded-md border border-blue-300 bg-blue-50 px-3 py-2 text-sm text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-blue-200">
          Este arquivo já foi aplicado em {dataHoraCurta(ultimo.criado_em)} — nada mudou.
        </p>
      )}
      {substitui && ultimo && !mesmoArquivo && (
        <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          <AlertTriangle className="mr-1 inline h-4 w-4" />
          Esta rodada já tem decisões de {dataHoraCurta(ultimo.criado_em)}. Confirmar vai <strong>SUBSTITUIR</strong> as decisões (o histórico fica guardado).{" "}
          {resumo.alterados} carro{resumo.alterados === 1 ? "" : "s"} mudaram de valor
          {voltamParaFaltam > 0 && <> · {voltamParaFaltam} já marcado{voltamParaFaltam === 1 ? "" : "s"} &quot;Já subi&quot; {voltamParaFaltam === 1 ? "vai" : "vão"} voltar para &quot;faltam&quot;</>}.
        </p>
      )}
      {contextoFalhou && (
        <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          Não consegui consultar o estoque atual: as faixas usam o custo da geração e não há aviso de &quot;custo mudou&quot;.{" "}
          <button type="button" onClick={() => void carregarContexto()} className="font-semibold underline">Tentar de novo</button>
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-live="polite">
        {cards.map((c) => (
          <button
            key={c.key}
            type="button"
            onClick={() => setFiltro(filtro === c.key ? "todos" : c.key)}
            aria-pressed={filtro === c.key}
            className={cn("rounded-xl border p-3 text-left transition", c.tom, filtro === c.key && "ring-2 ring-[var(--brand-600)] ring-offset-1 ring-offset-[var(--bg-app)]")}
          >
            <span className="flex items-center gap-2 text-xs font-medium">{c.icone} {c.label}</span>
            <span className="mt-1 block text-2xl font-bold tabular-nums">{c.n}</span>
          </button>
        ))}
      </div>

      {resumo.bloqueios > 0 ? (
        <p className="flex items-center gap-2 text-sm font-medium text-red-700 dark:text-red-400">
          <Ban className="h-4 w-4" /> Corrija {resumo.bloqueios === 1 ? "o bloqueio" : `os ${resumo.bloqueios} bloqueios`} para confirmar (ou marque &quot;não aplicar&quot;). Avisos não impedem.
        </p>
      ) : null}

      {precisaCiente && (
        <label className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          <input type="checkbox" checked={ciente} onChange={(e) => setCiente(e.target.checked)} className="mt-0.5 h-4 w-4" />
          <span>
            Não achei a identificação da rodada no arquivo (cópia para um arquivo novo?). Os carros foram casados por ID/placa dentro da {rotuloRodada(r.numero)}. Estou ciente.
          </span>
        </label>
      )}

      <div className="overflow-x-auto rounded-xl border border-[var(--border-soft)] bg-[var(--bg-surface)]">
        <table ref={tabelaRef} className="w-full text-sm">
          <thead className="border-b border-[var(--border-soft)] bg-[var(--bg-muted)] text-left text-[11px] uppercase tracking-wide text-[var(--text-muted)]">
            <tr>
              <th className="px-3 py-2 font-semibold">Placa</th>
              <th className="px-3 py-2 font-semibold">Modelo</th>
              <th className="px-3 py-2 text-right font-semibold">Custo de entrada</th>
              <th className="px-3 py-2 font-semibold">Mínimo</th>
              <th className="px-3 py-2 font-semibold">Compre por</th>
              {(origem === "manual" || arquivo?.temObservacao) && <th className="px-3 py-2 font-semibold">Observação</th>}
              <th className="px-3 py-2 font-semibold">Situação</th>
              <th className="px-3 py-2" aria-label="Ação" />
            </tr>
          </thead>
          <tbody>
            {visiveis.length === 0 && (
              <tr>
                <td colSpan={8} className="px-3 py-6 text-center text-[var(--text-muted)]">Nenhum carro neste grupo.</td>
              </tr>
            )}
            {visiveis.map((l) => (
              <LinhaResumo
                key={l.item.id}
                l={l}
                res={resultados.get(l.item.id)!}
                vigente={dados.vigentes.get(l.item.id) ?? null}
                mostrarObs={origem === "manual" || arquivo?.temObservacao === true}
                somenteLeitura={gravando}
                onChange={(patch) => atualizar(l.item.id, patch)}
                onBlur={() => reordenar(linhas)}
                onEnter={enterPulaCampo}
              />
            ))}
          </tbody>
        </table>
      </div>

      {arquivo && (arquivo.foraDaRodada.length > 0 || arquivo.foraDoArquivo > 0) && (
        <div className="rounded-xl border border-[var(--border-soft)] bg-[var(--bg-surface)] p-3 text-sm">
          <button type="button" onClick={() => setProblemasAbertos((v) => !v)} className="flex items-center gap-1 font-medium text-[var(--text-strong)]">
            <ChevronRight className={cn("h-4 w-4 transition", problemasAbertos && "rotate-90")} />
            Problemas do arquivo ({arquivo.foraDaRodada.length + (arquivo.foraDoArquivo > 0 ? 1 : 0)})
          </button>
          {problemasAbertos && (
            <ul className="mt-2 space-y-1 pl-6 text-xs text-[var(--text-body)]">
              {arquivo.foraDaRodada.map((f) => (
                <li key={f.linha} className="flex items-start gap-1.5">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                  Linha {f.linha}: {f.placa ? <>placa <span className="font-mono">{f.placa}</span></> : "carro"} não é desta rodada. Ignorada (gere uma rodada nova para ele).
                </li>
              ))}
              {arquivo.foraDoArquivo > 0 && (
                <li className="flex items-start gap-1.5">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                  {arquivo.foraDoArquivo} carro{arquivo.foraDoArquivo === 1 ? "" : "s"} da rodada não {arquivo.foraDoArquivo === 1 ? "veio" : "vieram"} no arquivo (linha apagada?). {arquivo.foraDoArquivo === 1 ? "Mantém" : "Mantêm"} a decisão anterior.
                </li>
              )}
            </ul>
          )}
        </div>
      )}

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border-soft)] bg-[var(--bg-surface)]/95 px-6 py-3 backdrop-blur md:left-[var(--sidebar-w,0px)]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-end gap-3">
          <p className="mr-auto text-sm text-[var(--text-body)]" aria-live="polite">
            {resumo.alterados} carro{resumo.alterados === 1 ? "" : "s"} {resumo.alterados === 1 ? "será gravado" : "serão gravados"} · {resumo.sem_decisao} sem decisão
            {resumo.excluidos > 0 && <> · {resumo.excluidos} não aplicado{resumo.excluidos === 1 ? "" : "s"}</>}
          </p>
          <button type="button" onClick={() => router.push("/mesa")} disabled={gravando} className={BOTAO_SECUNDARIO}>Cancelar</button>
          <button
            type="button"
            onClick={confirmar}
            disabled={!podeConfirmar}
            title={resumo.bloqueios > 0 ? `Corrija ${resumo.bloqueios} bloqueio${resumo.bloqueios === 1 ? "" : "s"}` : precisaCiente && !ciente ? "Marque que está ciente da identificação" : undefined}
            className={BOTAO_PRIMARIO}
          >
            {gravando ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : <CheckCircle2 className="h-4 w-4" />}
            {gravando ? "Gravando…" : substitui ? "Substituir decisões" : "Confirmar decisões"}
          </button>
        </div>
      </div>
    </div>
  );
}

const NIVEL_ICONE: Record<NivelLinha, React.ReactNode> = {
  bloqueio: <Ban className="h-3.5 w-3.5 shrink-0 text-red-600" aria-label="Bloqueio" />,
  aviso: <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-label="Aviso" />,
  sem_decisao: <Circle className="h-3.5 w-3.5 shrink-0 text-[var(--text-subtle)]" aria-label="Sem decisão" />,
  ok: <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-label="OK" />,
};

function LinhaResumo({
  l,
  res,
  vigente,
  mostrarObs,
  somenteLeitura,
  onChange,
  onBlur,
  onEnter,
}: {
  l: LinhaEdit;
  res: ResultadoValidacao;
  vigente: DecisaoVigente | null;
  mostrarObs: boolean;
  somenteLeitura: boolean;
  onChange: (patch: Partial<LinhaEdit>) => void;
  onBlur: () => void;
  onEnter: (e: React.KeyboardEvent<HTMLInputElement>) => void;
}) {
  const placa = l.item.placa;
  const msgId = `mesa-msg-${l.item.id}`;
  const blq = (codigos: string[]) => res.ocorrencias.some((o) => o.nivel === "bloqueio" && codigos.includes(o.codigo));
  const invalidoMin = blq(["VALOR_ILEGIVEL", "NEGATIVO", "PARECE_MILHAR", "MUITO_ABAIXO_CUSTO", "MUITO_ACIMA_CUSTO", "MUITO_ACIMA_FIPE"]);
  const invalidoCp = blq(["VALOR_ILEGIVEL", "NEGATIVO", "PARECE_MILHAR", "COMPRE_MENOR_MINIMO", "MUITO_ACIMA_FIPE"]);
  const input = (campo: "minimoTxt" | "compreTxt", orig: string, invalido: boolean, rotulo: string) => {
    const edit = l[campo] !== orig;
    return (
      <span className="inline-flex items-center gap-1">
        <input
          data-nav
          type="text"
          inputMode="decimal"
          value={l[campo]}
          disabled={somenteLeitura || l.excluida}
          onChange={(e) => onChange({ [campo]: e.target.value })}
          onBlur={onBlur}
          onKeyDown={onEnter}
          aria-label={`${rotulo} de ${placa}`}
          aria-invalid={invalido}
          aria-describedby={msgId}
          className={cn(
            "w-28 rounded-md border bg-[var(--bg-surface)] px-2 py-1 text-right tabular-nums text-[var(--text-strong)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-700)] disabled:opacity-50",
            invalido ? "border-red-500" : "border-[var(--border-base)]",
          )}
        />
        {edit && (
          <span title={`Editado aqui. No Excel: ${orig || "(vazio)"}`} className="text-[var(--text-muted)]">
            <Pencil className="h-3 w-3" aria-label="editado aqui" />
          </span>
        )}
      </span>
    );
  };
  const mudouVigente = vigente && res.mudou && (vigente.valor_minimo != null || vigente.valor_compre_por != null);

  return (
    <tr className={cn("border-b border-[var(--border-soft)] align-top last:border-0", l.excluida && "opacity-50", res.nivel === "bloqueio" && !l.excluida && "bg-red-50/60 dark:bg-red-950/20")}>
      <td className="whitespace-nowrap px-3 py-2 font-mono text-xs font-semibold text-[var(--text-strong)]">{placa}</td>
      <td className="max-w-[14rem] truncate px-3 py-2 text-xs text-[var(--text-body)]" title={l.item.modelo ?? ""}>{l.item.modelo ?? "—"}</td>
      <td className="whitespace-nowrap px-3 py-2 text-right text-xs tabular-nums">{reaisTela(l.item.custo_real)}</td>
      <td className="px-3 py-2">{input("minimoTxt", l.original.minimo, invalidoMin, "Mínimo")}</td>
      <td className="px-3 py-2">{input("compreTxt", l.original.compre, invalidoCp, "Compre por")}</td>
      {mostrarObs && (
        <td className="px-3 py-2">
          <input
            type="text"
            value={l.obsTxt}
            maxLength={LIMITES_MESA.observacaoMaxChars}
            disabled={somenteLeitura || l.excluida}
            onChange={(e) => onChange({ obsTxt: e.target.value })}
            onBlur={onBlur}
            aria-label={`Observação de ${placa}`}
            className="w-44 rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-2 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-[var(--brand-700)]"
          />
        </td>
      )}
      <td id={msgId} className="px-3 py-2 text-xs text-[var(--text-body)]">
        {l.excluida ? (
          <span className="text-[var(--text-muted)]">Não aplicada: mantém a decisão anterior</span>
        ) : (
          <ul className="space-y-0.5">
            {res.ocorrencias.length === 0 && <li className="flex items-center gap-1.5">{NIVEL_ICONE.ok} OK</li>}
            {res.ocorrencias.map((o, i) => (
              <li key={i} className="flex items-start gap-1.5">
                {NIVEL_ICONE[o.nivel === "info" ? "sem_decisao" : o.nivel === "bloqueio" ? "bloqueio" : "aviso"]}
                {o.mensagem}
              </li>
            ))}
            {mudouVigente && (
              <li className="text-[var(--text-muted)]">
                Antes: {reaisTela(vigente.valor_minimo)} / {reaisTela(vigente.valor_compre_por)}
              </li>
            )}
            {l.duplicado && !l.duplicado.iguais && (
              <li className="mt-1 space-y-0.5">
                {l.duplicado.alternativas.map((a) => (
                  <Fragment key={a.linha}>
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="radio"
                        name={`dup-${l.item.id}`}
                        onChange={() => {
                          const original = { minimo: txt(a.minimo), compre: txt(a.compre), obs: a.observacao ?? "" };
                          onChange({
                            minimoTxt: original.minimo,
                            compreTxt: original.compre,
                            obsTxt: original.obs,
                            original,
                            duplicado: { ...l.duplicado!, iguais: true },
                            placaConferencia: l.placaConferencia === undefined ? undefined : a.placaConferencia,
                          });
                        }}
                      />
                      Linha {a.linha}: {txt(a.minimo) || "vazio"} / {txt(a.compre) || "vazio"}
                    </label>
                  </Fragment>
                ))}
              </li>
            )}
          </ul>
        )}
      </td>
      <td className="whitespace-nowrap px-3 py-2 text-right">
        {(res.nivel === "bloqueio" || l.excluida) && (
          <button type="button" disabled={somenteLeitura} onClick={() => onChange({ excluida: !l.excluida })} className="text-xs font-medium text-[var(--brand-700)] underline dark:text-[var(--brand-300)]">
            {l.excluida ? "Aplicar" : "Não aplicar"}
          </button>
        )}
      </td>
    </tr>
  );
}
