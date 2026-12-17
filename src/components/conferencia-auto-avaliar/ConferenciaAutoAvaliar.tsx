"use client";

/**
 * Conferência Auto Avaliar — confere cada placa anunciada contra `vendas` e `veiculos_atual` no
 * Supabase.
 *
 * Duas fontes, as duas 100% leitura (nenhum RPC, nenhuma gravação):
 *  - o `.xls` "Veículos em Oferta" de sempre — caminho INTOCADO (parser da 2.2 →
 *    `entradasDoParse` → `classificarConferencia`);
 *  - as duas exportações novas `.xlsx` (Listagem de Anúncios + Resultados Gerenciais, Story
 *    2.3a), que alimentam o MESMO `classificarConferencia` com as placas Em oferta (CA8) e
 *    acrescentam colunas, alertas, "Fora de oferta", "No estoque e não anunciado" e o histórico
 *    de preço por placa — conforme o mockup aprovado pelo Marcos (16/12/2026);
 *  - opcionalmente, a exportação "Veículos Disponíveis" do Dashboard do portal (17/12/2026): dá o
 *    painel Anúncios × Veículos Disponíveis e a linha "Disponível (sem anúncio)" do quadro. Sem
 *    ela, nada muda.
 *
 * Diferente de `/repasses/importar`: aqui nada é gravado e o arquivo cobre TODAS as lojas.
 */

import { useCallback, useMemo, useState } from "react";
import { useDropzone } from "react-dropzone";
import type { AnuncioLido, MetaFonteAA } from "@/lib/auto-avaliar/anuncios/tipos";
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpDown,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CirclePause,
  CloudUpload,
  FileSpreadsheet,
  HelpCircle,
  History,
  PackageCheck,
  RotateCcw,
  Search,
  UploadCloud,
} from "lucide-react";
import {
  parseAutoAvaliarOfertasXls,
  mensagemErroArquivo,
} from "@/lib/parsers/auto-avaliar-ofertas-xls";
import {
  identificarArquivoAA,
  mensagemErroAnuncios,
  lerArquivoAnuncios,
  type ArquivoAA,
  type ParteArquivoAA,
} from "@/lib/parsers/auto-avaliar-anuncios-xlsx";
import {
  combinarPartes,
  montarFonteExportacoes,
  type FonteExportacoesAA,
} from "@/lib/conferencia-auto-avaliar/combinar-arquivos";
import {
  entradasDoParse,
  ROTULO_STATUS_CONFERENCIA,
  type EntradaConferencia,
  type ItemConferencia,
  type ResultadoConferencia,
  type StatusConferencia,
} from "@/lib/conferencia-auto-avaliar/classificar";
import { conferirContraOSistema } from "@/lib/conferencia-auto-avaliar/queries";
import { carregarDadosNbsAA, type DadosNbsAA } from "@/lib/conferencia-auto-avaliar/cruzamentos-queries";
import {
  agruparPorPlaca,
  entradasDosAnuncios,
  montarVisaoAA,
  percentualDoMinimo,
  somarResumoComDisponiveis,
  PARAMETROS_AA,
  visualizacoesNaJanela,
  type ChaveAlertaAA,
  type PlacaAA,
  type ResumoTotalAA,
  type VisaoAA,
} from "@/lib/conferencia-auto-avaliar/anuncios";
import { cn, formatBRL, formatBRLCents, formatInt } from "@/lib/utils";
import { formatarDataBR } from "@/lib/utils/data-local";
import { placaCasa } from "@/lib/utils/placa";
import { FaixaErro } from "@/components/ui/EstadoCarga";
import { SegmentedToggle } from "@/components/ui/SegmentedToggle";
import { StatusChip } from "@/components/ui/StatusChip";
import { mensagemDeErro } from "@/lib/ui/estado-lista";
import {
  AlertasAA,
  AvisoMapeamentoAA,
  AvisoSemSaidas,
  AvisoSoEmOferta,
  BlocoVendidosAA,
  GavetaHistoricoAA,
  GruposAA,
  PainelPortalAA,
  QuadroPresencaAA,
  SeloFonteExportacoes,
  SeloFonteXls,
  SelosAlerta,
  SituacaoChip,
  dataHoraCurta,
  irPara,
  reais,
  type CelulaPresenca,
  type ChaveChip,
} from "@/components/conferencia-auto-avaliar/PainelAnunciosAA";

/**
 * "error" = problema do ARQUIVO (pede outro arquivo).
 * "erro_consulta" = o arquivo foi lido, mas a consulta ao sistema falhou: as
 * entradas ficam em memória e "Tentar de novo" refaz só a consulta — sem novo
 * upload e sem mostrar resultado (nada de "não encontrado" falso).
 */
type Status = "idle" | "parsing" | "conferindo" | "done" | "error" | "erro_consulta";

type Filtro = "todos" | StatusConferencia | `al:${ChaveAlertaAA}`;

type FonteXls = { tipo: "xls"; nome: string };
/** Guarda só o que já foi lido de cada arquivo (sem os bytes): é o que "adicionar o que falta" junta. */
type FonteExportacoes = { tipo: "exportacoes" } & FonteExportacoesAA;
type Fonte = FonteXls | FonteExportacoes;

type Visao = "completa" | "hoje";
type Ordem = { col: "dias" | "vis7"; dir: 1 | -1 } | null;

const ROTULO_FILTRO: Record<StatusConferencia, string> = {
  vendido: "Vendidos — pode tirar do anúncio",
  estoque: "Em estoque",
  nao_encontrado: "Não encontrados",
};

const ROTULO_FILTRO_ALERTA: Record<ChaveAlertaAA, string> = {
  sem_compre_por: "Anúncio sem Compre por",
  minimo_acima: "Mínimo acima do Compre por",
  oferta_abaixo: "Oferta abaixo do Mínimo",
  oferta_atingiu: "Oferta atingiu o Mínimo",
  sem_visualizacao: "Sem visualização em 7 dias",
  mais_90_dias: "> 90 dias no Auto Avaliar",
  aguardando_aprovacao: "Aguardando aprovação",
};

/** Chips que dependem do arquivo que faltou (CA10). */
const DEPENDEM_DOS_RESULTADOS: readonly ChaveChip[] = ["sem_visualizacao", "oferta_abaixo", "oferta_atingiu"];
const DEPENDEM_DA_LISTAGEM: readonly ChaveChip[] = ["mais_90_dias"];

/** Id da seção recolhível "Ver mais detalhes" (painel, quadro, alertas, tabela e grupos). */
const ID_DETALHES = "detalhes-conferencia-aa";

export function ConferenciaAutoAvaliar() {
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);
  const [fonte, setFonte] = useState<Fonte | null>(null);
  const [resultado, setResultado] = useState<ResultadoConferencia | null>(null);
  const [nbs, setNbs] = useState<DadosNbsAA | null>(null);
  const [agora, setAgora] = useState<Date | null>(null);
  const [filtro, setFiltro] = useState<Filtro>("todos");
  const [visaoColunas, setVisaoColunas] = useState<Visao>("completa");
  const [busca, setBusca] = useState("");
  const [ordem, setOrdem] = useState<Ordem>(null);
  const [historico, setHistorico] = useState<string | null>(null);
  const [celulaPresenca, setCelulaPresenca] = useState<CelulaPresenca | null>(null);
  /** "Ver mais detalhes" — fechado por padrão; lembrado só nesta sessão da página. */
  const [detalhesAbertos, setDetalhesAbertos] = useState(false);
  /** Entradas do último arquivo lido — reaproveitadas no "Tentar de novo" da consulta. */
  const [entradas, setEntradas] = useState<EntradaConferencia[] | null>(null);

  const resetar = useCallback(() => {
    setStatus("idle");
    setError(null);
    setFonte(null);
    setResultado(null);
    setNbs(null);
    setFiltro("todos");
    setEntradas(null);
    setBusca("");
    setHistorico(null);
    setCelulaPresenca(null);
    setDetalhesAbertos(false);
  }, []);

  const conferir = useCallback(async (lidas: EntradaConferencia[], f: Fonte) => {
    setStatus("conferindo");
    setError(null);
    try {
      if (f.tipo === "exportacoes") {
        const placas = [
          ...new Set([...f.anuncios.map((a) => a.placa_norm), ...(f.disponiveis?.veiculos ?? []).map((v) => v.placa_norm)].filter((p) => p !== "")),
        ];
        const [conferido, dados] = await Promise.all([conferirContraOSistema(lidas), carregarDadosNbsAA(placas)]);
        setNbs(dados);
        setResultado(conferido);
      } else {
        setResultado(await conferirContraOSistema(lidas));
      }
      setAgora(new Date());
      setStatus("done");
    } catch (err) {
      setError(mensagemDeErro(err));
      setStatus("erro_consulta");
    }
  }, []);

  const onDrop = useCallback(
    async (accepted: File[]) => {
      if (accepted.length === 0) return;
      const anterior = fonte;

      setStatus("parsing");
      setError(null);
      setResultado(null);
      setNbs(null);
      setFiltro("todos");
      setEntradas(null);
      setHistorico(null);
      setCelulaPresenca(null);

      let lidas: EntradaConferencia[];
      let nova: Fonte;
      try {
        const arquivos: ArquivoAA[] = await Promise.all(
          accepted.map(async (f) => ({ nome: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })),
        );
        const tipos = arquivos.map((a) => identificarArquivoAA(a.bytes));

        if (tipos.includes("xls_antigo")) {
          if (arquivos.length > 1) {
            setFonte({ tipo: "xls", nome: arquivos.map((a) => a.nome).join(" + ") });
            setError(
              tipos.every((t) => t === "xls_antigo")
                ? "Suba um .xls por vez."
                : "Suba um tipo por vez: o .xls antigo OU as .xlsx novas.",
            );
            setStatus("error");
            return;
          }
          // Caminho de sempre, intocado (CA1/CA4).
          setFonte({ tipo: "xls", nome: arquivos[0].nome });
          const parse = parseAutoAvaliarOfertasXls(arquivos[0].bytes, arquivos[0].nome);
          if (!parse.ok) {
            setError(mensagemErroArquivo(parse.erro));
            setStatus("error");
            return;
          }
          lidas = entradasDoParse(parse);
          nova = { tipo: "xls", nome: arquivos[0].nome };
        } else {
          const novas: ParteArquivoAA[] = [];
          for (const arq of arquivos) {
            const r = lerArquivoAnuncios(arq);
            if (!r.ok) {
              setFonte({ tipo: "xls", nome: arquivos.map((a) => a.nome).join(" + ") });
              setError(mensagemErroAnuncios(r.erro));
              setStatus("error");
              return;
            }
            novas.push(r.parte);
          }
          // "Adicionar o que falta" (CA10): tipos que a conferência ainda não tem se somam a ela.
          const f = montarFonteExportacoes(combinarPartes(anterior?.tipo === "exportacoes" ? anterior.partes : null, novas));
          lidas = entradasDosAnuncios(agruparPorPlaca(f.anuncios));
          nova = { tipo: "exportacoes", ...f };
          setOrdem({ col: "dias", dir: -1 });
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Erro desconhecido");
        setStatus("error");
        return;
      }

      setFonte(nova);
      setEntradas(lidas);
      await conferir(lidas, nova);
    },
    [conferir, fonte],
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: {
      "application/vnd.ms-excel": [".xls"],
      "text/html": [".xls"],
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
    },
    maxFiles: 3,
    // Resultados Gerenciais de 30 dias ≈ 420 KB; o .xls antigo, poucos KB.
    maxSize: 20 * 1024 * 1024,
    disabled: status === "parsing" || status === "conferindo",
  });

  const exportacoes = fonte?.tipo === "exportacoes" ? fonte : null;

  const visao: VisaoAA | null = useMemo(() => {
    if (!exportacoes || !nbs || !agora) return null;
    const d = exportacoes.disponiveis;
    return montarVisaoAA(exportacoes.anuncios, exportacoes.meta, agora, nbs, undefined, undefined,
      d ? { veiculos: d.veiculos, total_rodape: d.total_rodape, temAnuncios: exportacoes.temAnuncios } : null);
  }, [exportacoes, nbs, agora]);

  /** Com Disponíveis, os cards somam anunciados + cadastrados sem anúncio (cada placa uma vez). */
  const resumoTotal: ResumoTotalAA | null =
    resultado && visao?.disponiveis ? somarResumoComDisponiveis(resultado.resumo, visao.disponiveis.linhasQuadro) : null;

  const nomeArquivo = fonte ? (fonte.tipo === "xls" ? fonte.nome : Object.values(fonte.meta.arquivos).join(" + ")) : null;
  const mostrarResultado = resultado !== null && status === "done";
  /** Só o arquivo de Veículos Disponíveis: sem anúncios, só o painel e o quadro deles. */
  const soDisponiveis = exportacoes !== null && !exportacoes.temAnuncios;
  const temHistorico = (p: string) => visao?.porPlaca.has(p) ?? false;

  /** Abre "Ver mais detalhes" (se fechado) e rola até um bloco dele, depois que o React mostrar a seção. */
  const abrirDetalhesEIr = (id: string) => {
    setDetalhesAbertos(true);
    window.requestAnimationFrame(() => irPara(id));
  };
  /** Card clicado com filtro novo: filtra a tabela (que mora nos detalhes) e leva até ela. */
  const filtrarEIrParaTabela = (f: Filtro) => {
    setFiltro(f);
    abrirDetalhesEIr("tabela-conferencia-aa");
  };

  return (
    <div className="space-y-4">
      {mostrarResultado && fonte?.tipo === "xls" && <SeloFonteXls nome={fonte.nome} />}
      {mostrarResultado && exportacoes && visao && (
        <>
          <SeloFonteExportacoes
            meta={exportacoes.meta}
            estoqueDe={nbs?.estoqueDe ?? null}
            anunciantesSemMapa={visao.anunciantesSemMapa}
            composicao={exportacoes.composicao}
            avisosDisponiveis={exportacoes.disponiveis?.avisos ?? []}
            mostrarMapeamento={false}
          />
          {!soDisponiveis && visao.soEmOferta && <AvisoSoEmOferta />}
          {!soDisponiveis && visao.semSaidas && !visao.soEmOferta && <AvisoSemSaidas />}
        </>
      )}

      {status === "erro_consulta" && (
        <FaixaErro
          mensagem={`O arquivo foi lido, mas não consegui consultar o sistema. Nenhum resultado foi mostrado para não parecer que os carros não existem. (${error})`}
          onTentar={entradas && fonte ? () => void conferir(entradas, fonte) : undefined}
        />
      )}

      {mostrarResultado && resultado && !soDisponiveis && (
        <ResumoCards
          resumo={resultado.resumo}
          detalhe={resumoTotal}
          filtro={filtro}
          onFiltro={filtrarEIrParaTabela}
          onLimpar={() => setFiltro("todos")}
          onFora={() => abrirDetalhesEIr("grupo-fora-de-oferta")}
          fora={visao ? (visao.soEmOferta ? null : visao.fora.length) : null}
          apoioFora={
            !visao
              ? "não vem no .xls antigo"
              : visao.soEmOferta
                ? "exportação só com Em oferta"
                : `+ ${formatInt(visao.carencia.length)} aguardando republicação`
          }
        />
      )}

      {mostrarResultado && resultado && exportacoes && visao?.disponiveis && (
        <BlocoVendidosAA
          anunciados={soDisponiveis ? null : resultado.itens.filter((i) => i.status === "vendido")}
          cadastrados={visao.disponiveis.vendidosCadastrados}
          onHistorico={setHistorico}
          temHistorico={temHistorico}
        />
      )}

      <details open className="group/upl rounded-superficie border border-line bg-[var(--bg-surface)]">
        <summary className="flex cursor-pointer list-none items-center gap-2.5 p-3.5 text-[14px] font-bold text-[var(--text-strong)] [&::-webkit-details-marker]:hidden">
          <ChevronRight className="size-4 transition-transform duration-150 group-open/upl:rotate-90 motion-reduce:transition-none" aria-hidden="true" />
          <CloudUpload className="size-4" aria-hidden="true" />
          Subir arquivo manualmente
          <span className="text-[12.5px] font-medium text-[var(--text-muted)]">
            · .xls Veículos em Oferta ou as exportações novas
          </span>
        </summary>
        <div className="px-3.5 pb-3.5">
          <p className="mb-2 text-sm font-medium text-[var(--text-strong)]">
            Suba o .xls &quot;Veículos em Oferta&quot; do Auto Avaliar
          </p>
          <div
            {...getRootProps()}
            className={cn(
              "cursor-pointer rounded-xl border-2 border-dashed p-8 text-center transition",
              isDragActive
                ? "border-[var(--brand-600)] bg-[var(--brand-50)] dark:bg-[var(--brand-900)]/20"
                : "border-[var(--border-base)] bg-[var(--bg-muted)]",
              (status === "parsing" || status === "conferindo") && "cursor-wait opacity-60",
            )}
          >
            <input {...getInputProps()} />
            <UploadCloud className="mx-auto h-10 w-10 text-[var(--text-subtle)]" />
            <p className="mt-3 text-sm font-medium text-[var(--text-strong)]">
              {isDragActive ? "Solte aqui" : "Arraste o arquivo ou clique"}
            </p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              .xls do Auto Avaliar ou as .xlsx: Listagem de Anúncios + Resultados Gerenciais (Status = Todos, últimos 30 dias) e,
              se quiser, Veículos Disponíveis (Dashboard do portal)
            </p>
          </div>

          <p className="mt-4 rounded-md border border-[var(--border-soft)] bg-[var(--bg-muted)] px-3 py-2 text-[11px] text-[var(--text-body)]">
            Só leitura: compara o arquivo contra o sistema e mostra o resultado. Nada é gravado.
          </p>

          {nomeArquivo && (
            <div className="mt-3 rounded-lg border border-[var(--border-soft)] bg-[var(--bg-surface)] p-3">
              <div className="flex items-center gap-3">
                <FileSpreadsheet className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-[var(--text-strong)]">{nomeArquivo}</p>
                  {status === "parsing" && (
                    <p className="mt-1 flex items-center gap-2 text-xs text-blue-600">
                      <RotateCcw className="h-3 w-3 animate-spin motion-reduce:animate-none" /> Lendo o arquivo…
                    </p>
                  )}
                  {status === "conferindo" && (
                    <p className="mt-1 flex items-center gap-2 text-xs text-blue-600">
                      <RotateCcw className="h-3 w-3 animate-spin motion-reduce:animate-none" /> Conferindo contra o sistema…
                    </p>
                  )}
                  {status === "done" && resultado && fonte?.tipo === "xls" && (
                    <p className="mt-1 flex items-center gap-2 text-xs font-medium text-green-700">
                      <CheckCircle2 className="h-3 w-3" /> Conferência concluída — {formatInt(resultado.resumo.total)}{" "}
                      {resultado.resumo.total === 1 ? "linha" : "linhas"} no arquivo.
                    </p>
                  )}
                  {status === "done" && resultado && soDisponiveis && exportacoes.disponiveis && (
                    <p className="mt-1 flex items-center gap-2 text-xs font-medium text-green-700">
                      <CheckCircle2 className="h-3 w-3" /> Conferência concluída — {formatInt(exportacoes.disponiveis.veiculos.length)} veículos
                      disponíveis
                      <span className="text-warn"> · faltou: Listagem de Anúncios + Resultados Gerenciais (solte para completar)</span>
                    </p>
                  )}
                  {status === "done" && resultado && exportacoes && !soDisponiveis && (
                    <p className="mt-1 flex items-center gap-2 text-xs font-medium text-green-700">
                      <CheckCircle2 className="h-3 w-3" /> Conferência concluída — {formatInt(exportacoes.meta.total_anuncios)} anúncios ·{" "}
                      {formatInt(visao?.placas.length ?? 0)} placas · período {dataHoraCurta(exportacoes.meta.periodo.de).slice(0, 5)} a{" "}
                      {dataHoraCurta(exportacoes.meta.periodo.ate).slice(0, 5)}
                      {exportacoes.disponiveis && <> · {formatInt(exportacoes.disponiveis.veiculos.length)} veículos disponíveis</>}
                      {exportacoes.composicao === "parcial" && exportacoes.meta.falta && (
                        <span className="text-warn">
                          {" "}
                          · faltou: {exportacoes.meta.falta === "resultados" ? "Resultados Gerenciais" : "Listagem de Anúncios"} (solte só ele para completar)
                        </span>
                      )}
                    </p>
                  )}
                  {status === "error" && (
                    <p className="mt-1 flex items-center gap-2 text-xs text-red-600">
                      <AlertCircle className="h-3 w-3" /> {error}
                    </p>
                  )}
                </div>
                {(status === "done" || status === "error" || status === "erro_consulta") && (
                  <button
                    type="button"
                    onClick={resetar}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-body)] hover:bg-[var(--bg-muted)]"
                  >
                    <RotateCcw className="h-3 w-3" /> Subir outro arquivo
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </details>

      {mostrarResultado && resultado && (
        <section aria-labelledby="titulo-detalhes-aa" className="rounded-superficie border border-line bg-[var(--bg-surface)]">
          <h2 id="titulo-detalhes-aa">
            <button
              type="button"
              aria-expanded={detalhesAbertos}
              aria-controls={ID_DETALHES}
              onClick={() => setDetalhesAbertos((a) => !a)}
              className="flex w-full flex-wrap items-center gap-x-2.5 gap-y-1 rounded-superficie p-3.5 text-left text-[14px] font-bold text-[var(--text-strong)] hover:bg-surf2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acc"
            >
              <ChevronDown
                className={cn("size-4 transition-transform duration-150 motion-reduce:transition-none", !detalhesAbertos && "-rotate-90")}
                aria-hidden="true"
              />
              {detalhesAbertos ? "Ocultar detalhes" : "Ver mais detalhes"}
              <span className="text-[12.5px] font-medium text-[var(--text-muted)]">· {resumoDetalhes(exportacoes !== null, soDisponiveis, visao?.disponiveis != null)}</span>
              {!detalhesAbertos && filtro !== "todos" && (
                <span className="basis-full pl-[26px] text-[12.5px] font-semibold text-acc">Filtro ativo: {nomeFiltro(filtro)}</span>
              )}
            </button>
          </h2>
          <div id={ID_DETALHES} hidden={!detalhesAbertos} className="space-y-4 border-t border-line p-3.5">
            {mostrarResultado && resultado && fonte?.tipo === "xls" && (
              <section>
                <h3 className="mb-1.5 text-[14px] font-bold text-[var(--text-strong)]">Alertas do Auto Avaliar</h3>
                <p className="text-apoio text-[var(--text-muted)]">
                  Não calculados: o .xls antigo não traz preço, visualizações nem quem saiu da oferta. Suba as duas exportações novas para ver os alertas.
                </p>
              </section>
            )}

            {mostrarResultado && resultado && exportacoes && visao?.disponiveis && (
              <PainelPortalAA d={visao.disponiveis} onHistorico={setHistorico} temHistorico={temHistorico} />
            )}

            {mostrarResultado && resultado && exportacoes && visao && (
              <QuadroPresencaAA
                linhas={soDisponiveis ? [] : visao.presenca}
                disponiveis={visao.disponiveis?.linhasQuadro ?? null}
                ativa={celulaPresenca}
                onSelecionar={setCelulaPresenca}
                onHistorico={setHistorico}
                temHistorico={temHistorico}
              />
            )}

            {mostrarResultado && resultado && exportacoes && visao && agora && !soDisponiveis && (
              <AlertasAA
                contagem={contarChips(resultado, visao)}
                desligados={
                  new Set<ChaveChip>(
                    exportacoes.meta.falta === "resultados"
                      ? DEPENDEM_DOS_RESULTADOS
                      : exportacoes.meta.falta === "listagem"
                        ? DEPENDEM_DA_LISTAGEM
                        : [],
                  )
                }
                ativo={filtro.startsWith("al:") ? (filtro.slice(3) as ChaveAlertaAA) : null}
                onFiltrar={(c) => setFiltro((f) => (f === `al:${c}` ? "todos" : (`al:${c}` as Filtro)))}
              />
            )}

            {mostrarResultado && resultado && !soDisponiveis && (
              <div id="tabela-conferencia-aa" tabIndex={-1} className="scroll-mt-4 outline-none">
                <TabelaConferencia
                  resultado={resultado}
                  filtro={filtro}
                  onFiltro={setFiltro}
                  cadastrados={resumoTotal?.cadastrados ?? null}
                  visao={visao}
                  meta={exportacoes?.meta ?? null}
                  agora={agora}
                  colunas={exportacoes ? visaoColunas : "hoje"}
                  onColunas={exportacoes ? setVisaoColunas : null}
                  busca={busca}
                  onBusca={setBusca}
                  ordem={ordem}
                  onOrdem={setOrdem}
                  onHistorico={setHistorico}
                  onIr={abrirDetalhesEIr}
                />
              </div>
            )}

            {mostrarResultado && resultado && !soDisponiveis && (
              <GruposAA
                visao={visao}
                motivoVazio={
                  fonte?.tipo === "xls"
                    ? {
                        fora: "Vazio porque o .xls antigo só tem \"Em oferta\" — quem saiu da oferta não aparece nele.",
                        naoAnunciado: "Não calculado: o .xls antigo não diz quais anúncios existiram na janela.",
                      }
                    : visao?.soEmOferta
                      ? {
                          fora: "Vazio porque esta exportação só tem \"Em oferta\" — quem saiu da oferta não aparece nela.",
                          naoAnunciado: "Não calculado: sem os anúncios Suspensos e Vendidos, carro que já teve anúncio pareceria não anunciado.",
                        }
                      : null
                }
                onHistorico={setHistorico}
              />
            )}

            {exportacoes && <AvisoMapeamentoAA />}
          </div>
        </section>
      )}

      {exportacoes && visao && agora && (
        <GavetaHistoricoAA
          placa={historico ? visao.porPlaca.get(historico) ?? null : null}
          onFechar={() => setHistorico(null)}
          agora={agora}
          statusConferencia={
            historico
              ? (() => {
                  const it = resultado?.itens.find((i) => i.entrada.placa_norm === historico);
                  return it ? ROTULO_STATUS_CONFERENCIA[it.status] : null;
                })()
              : null
          }
        />
      )}
    </div>
  );
}

/** Rótulos dos cards de resumo (também usados no aviso "Filtro ativo"). */
const ROTULO_CARD: Record<"todos" | StatusConferencia, string> = {
  todos: "Total no arquivo",
  vendido: "Vendidos",
  estoque: "Em estoque",
  nao_encontrado: "Não encontrados",
};

function nomeFiltro(f: Filtro): string {
  return f.startsWith("al:") ? ROTULO_FILTRO_ALERTA[f.slice(3) as ChaveAlertaAA] : ROTULO_CARD[f as "todos" | StatusConferencia];
}

/** O que mora em "Ver mais detalhes", conforme a fonte importada. */
function resumoDetalhes(exportacoes: boolean, soDisponiveis: boolean, comDisponiveis: boolean): string {
  if (!exportacoes) return "alertas, tabela completa, fora de oferta e não anunciados";
  if (soDisponiveis) return "painel do portal e visão por placa";
  const partes = [
    ...(comDisponiveis ? ["painel do portal"] : []),
    "visão por placa",
    "alertas",
    "tabela completa",
    "fora de oferta",
    "não anunciados",
  ];
  return `${partes.slice(0, -1).join(", ")} e ${partes[partes.length - 1]}`;
}

/** Contagem dos chips: alertas de linha contam só as placas da tabela (Em oferta); grupos, o grupo. */
function contarChips(resultado: ResultadoConferencia, visao: VisaoAA): Record<ChaveChip, number> {
  const c: Record<ChaveChip, number> = {
    fora_estoque: visao.fora.filter((f) => f.estado === "republicar").length,
    nao_anunciado: visao.naoAnunciados.length,
    sem_compre_por: 0,
    minimo_acima: 0,
    oferta_abaixo: 0,
    oferta_atingiu: 0,
    sem_visualizacao: 0,
    mais_90_dias: 0,
    aguardando_aprovacao: 0,
  };
  for (const it of resultado.itens) {
    for (const a of visao.alertasPorPlaca.get(it.entrada.placa_norm) ?? []) if (a.chave !== "aguardando_aprovacao") c[a.chave]++;
  }
  for (const p of visao.placas) {
    if ((visao.alertasPorPlaca.get(p.placa_norm) ?? []).some((a) => a.chave === "aguardando_aprovacao")) c.aguardando_aprovacao++;
  }
  return c;
}

// ─── Resumo ────────────────────────────────────────────────────────────────

function ResumoCards({
  resumo,
  detalhe,
  filtro,
  onFiltro,
  onLimpar,
  onFora,
  fora,
  apoioFora,
}: {
  resumo: ResultadoConferencia["resumo"];
  /** Com Disponíveis: os cards mostram a soma e a quebra anunciados + cadastrados. `null` = só a Listagem. */
  detalhe: ResumoTotalAA | null;
  filtro: Filtro;
  /** Ativa um filtro novo (abre os detalhes e leva à tabela). */
  onFiltro: (f: Filtro) => void;
  /** Card já ativo clicado de novo: só limpa o filtro, sem abrir nem rolar. */
  onLimpar: () => void;
  /** Leva ao grupo "Fora de oferta" (abre "Ver mais detalhes"). */
  onFora: () => void;
  /** `null` = não dá para calcular com esta fonte. */
  fora: number | null;
  apoioFora: string;
}) {
  const r = detalhe?.total ?? resumo;
  const quebra = (k: keyof ResultadoConferencia["resumo"], cadastrados: string): string | null =>
    detalhe ? `${formatInt(detalhe.anunciados[k])} anunciados + ${formatInt(detalhe.cadastrados[k])} ${cadastrados}` : null;
  const cards: { key: Filtro; label: string; valor: number; apoio: string | null; tone: string; icon: React.ReactNode }[] = [
    {
      key: "todos",
      label: ROTULO_CARD["todos"],
      valor: r.total,
      apoio: quebra("total", "cadastrados sem anúncio"),
      tone: "border-[var(--border-soft)] bg-[var(--bg-surface)] text-[var(--text-strong)]",
      icon: <FileSpreadsheet className="h-4 w-4 text-[var(--text-muted)]" />,
    },
    {
      key: "vendido",
      label: ROTULO_CARD["vendido"],
      valor: r.vendidos,
      apoio: quebra("vendidos", "cadastrados"),
      tone: "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200",
      icon: <CheckCircle2 className="h-4 w-4" />,
    },
    {
      key: "estoque",
      label: ROTULO_CARD["estoque"],
      valor: r.em_estoque,
      apoio: quebra("em_estoque", "cadastrados"),
      tone: "border-[var(--border-soft)] bg-[var(--bg-muted)] text-[var(--text-strong)]",
      icon: <PackageCheck className="h-4 w-4 text-[var(--text-muted)]" />,
    },
    {
      key: "nao_encontrado",
      label: ROTULO_CARD["nao_encontrado"],
      valor: r.nao_encontrados,
      apoio: quebra("nao_encontrados", "cadastrados"),
      tone: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200",
      icon: <AlertTriangle className="h-4 w-4" />,
    },
  ];

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-[repeat(4,minmax(0,1fr))_1px_minmax(0,1fr)]">
      {cards.map((c) => (
        <button
          key={c.key}
          type="button"
          onClick={() => (filtro === c.key ? onLimpar() : onFiltro(c.key))}
          className={cn(
            "rounded-xl border p-3 text-left transition",
            c.tone,
            filtro === c.key && "ring-2 ring-[var(--brand-600)] ring-offset-1 ring-offset-[var(--bg-app)]",
          )}
        >
          <div className="flex items-center gap-2 text-xs font-medium">
            {c.icon}
            {c.label}
          </div>
          <p className="mt-1 text-2xl font-bold tabular-nums">{formatInt(c.valor)}</p>
          {c.apoio && <p className="text-[11.5px] opacity-75">{c.apoio}</p>}
        </button>
      ))}
      <span className="my-1.5 hidden w-px self-stretch bg-line2 lg:block" aria-hidden="true" />
      <button
        type="button"
        onClick={onFora}
        className="rounded-xl border border-dashed border-[var(--border-soft)] bg-[var(--bg-surface)] p-3 text-left text-[var(--text-strong)] transition max-sm:col-span-2"
      >
        <div className="flex items-center gap-2 text-xs font-medium">
          <CirclePause className="h-4 w-4 text-[var(--text-muted)]" />
          Fora de oferta
        </div>
        <p className="mt-1 text-2xl font-bold tabular-nums">{fora === null ? "—" : formatInt(fora)}</p>
        <p className="text-[11.5px] text-[var(--text-muted)]">{apoioFora}</p>
      </button>
    </div>
  );
}

// ─── Tabela ────────────────────────────────────────────────────────────────

const BADGE_STATUS: Record<StatusConferencia, string> = {
  vendido:
    "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300",
  estoque:
    "border-[var(--border-soft)] bg-[var(--bg-muted)] text-[var(--text-body)]",
  nao_encontrado:
    "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200",
};

const TH = "py-1.5 pr-2 font-semibold";
const TH_NOVA = cn(TH, "bg-[color-mix(in_srgb,var(--acc)_5%,transparent)] whitespace-nowrap");

function DetalheVenda({ item }: { item: ItemConferencia }) {
  if (item.status === "vendido" && item.venda) {
    return (
      <span>
        <span className="font-semibold tabular-nums">{formatBRLCents(item.venda.valor_venda)}</span>
        {" · "}
        {formatarDataBR(item.venda.data_venda)}
        {item.venda.cliente_nome && (
          <>
            {" · "}
            {item.venda.cliente_nome}
          </>
        )}
        {item.venda.vendedor_nome && (
          <>
            {" · "}
            {item.venda.vendedor_nome}
          </>
        )}
      </span>
    );
  }
  return <span className="text-[var(--text-subtle)]">—</span>;
}

function TabelaConferencia({
  resultado,
  filtro,
  onFiltro,
  cadastrados,
  visao,
  meta,
  agora,
  colunas,
  onColunas,
  busca,
  onBusca,
  ordem,
  onOrdem,
  onHistorico,
  onIr,
}: {
  resultado: ResultadoConferencia;
  filtro: Filtro;
  onFiltro: (f: Filtro) => void;
  /** Disponíveis sem anúncio: a tabela é só dos anunciados; os vendidos deles estão na lista do painel. */
  cadastrados: ResultadoConferencia["resumo"] | null;
  visao: VisaoAA | null;
  meta: MetaFonteAA | null;
  agora: Date | null;
  colunas: Visao;
  onColunas: ((v: Visao) => void) | null;
  busca: string;
  onBusca: (b: string) => void;
  ordem: Ordem;
  onOrdem: (o: Ordem) => void;
  onHistorico: (placa: string) => void;
  /** Rola até um bloco de "Ver mais detalhes" (o quadro), garantindo a seção aberta. */
  onIr: (id: string) => void;
}) {
  const completa = colunas === "completa" && visao !== null && agora !== null;
  const semResultados = meta?.falta === "resultados";
  const janela = PARAMETROS_AA.janelaVisualizacaoDias;

  const placaDe = (it: ItemConferencia): PlacaAA | null => visao?.porPlaca.get(it.entrada.placa_norm) ?? null;
  const vis7 = (p: PlacaAA | null): number | null => (p && agora ? visualizacoesNaJanela(p, agora, janela) : null);

  let itens = resultado.itens;
  if (filtro.startsWith("al:")) {
    const k = filtro.slice(3);
    itens = itens.filter((i) => (visao?.alertasPorPlaca.get(i.entrada.placa_norm) ?? []).some((a) => a.chave === k));
  } else if (filtro !== "todos") {
    itens = itens.filter((i) => i.status === filtro);
  }
  if (busca.trim() !== "") itens = itens.filter((i) => placaCasa(i.entrada.placa_raw || i.entrada.placa_norm, busca));
  if (ordem && visao) {
    const valor = (i: ItemConferencia): number => {
      const p = placaDe(i);
      return (ordem.col === "dias" ? p?.atual.dias_no_auto_avaliar : vis7(p)) ?? -1;
    };
    itens = [...itens].sort((a, b) => (valor(a) - valor(b)) * ordem.dir);
  }

  if (resultado.itens.length === 0) {
    return (
      <p className="rounded-lg border border-[var(--border-soft)] bg-[var(--bg-surface)] p-4 text-sm text-[var(--text-muted)]">
        O arquivo não trouxe nenhuma linha legível.
      </p>
    );
  }

  const titulo =
    filtro === "todos" ? "Todos os carros em oferta" : filtro.startsWith("al:") ? ROTULO_FILTRO_ALERTA[filtro.slice(3) as ChaveAlertaAA] : ROTULO_FILTRO[filtro as StatusConferencia];

  /** Em estoque / Não encontrados dos Disponíveis: não estão na tabela, estão no quadro. */
  const cadastradosNoQuadro =
    cadastrados === null ? 0 : filtro === "estoque" ? cadastrados.em_estoque : filtro === "nao_encontrado" ? cadastrados.nao_encontrados : 0;

  const botaoOrdem = (col: "dias" | "vis7", rotulo: string) => (
    <button
      type="button"
      onClick={() => onOrdem(ordem?.col === col ? { col, dir: ordem.dir === 1 ? -1 : 1 } : { col, dir: -1 })}
      className="inline-flex items-center gap-1 uppercase hover:text-[var(--text-strong)]"
      aria-label={`Ordenar por ${rotulo}`}
    >
      {rotulo}
      <ArrowUpDown className="size-3" aria-hidden="true" />
    </button>
  );

  return (
    <div>
      <div className="mb-2.5 flex flex-wrap items-center gap-2.5">
        <span className="text-[15px] font-bold text-[var(--text-strong)]">{titulo}</span>
        <span className="text-[12.5px] text-[var(--text-muted)]">
          {formatInt(itens.length)} {itens.length === 1 ? "carro" : "carros"}
        </span>
        {filtro !== "todos" && (
          <button type="button" onClick={() => onFiltro("todos")} className="text-[13px] font-bold text-acc underline underline-offset-[3px]">
            limpar filtro
          </button>
        )}
        {filtro === "vendido" && cadastrados !== null && cadastrados.vendidos > 0 && (
          <button type="button" onClick={() => irPara("bloco-vendidos-aa")} className="text-[13px] font-bold text-acc underline underline-offset-[3px]">
            + {formatInt(cadastrados.vendidos)} {cadastrados.vendidos === 1 ? "cadastrado" : "cadastrados"} sem anúncio — ver lista
          </button>
        )}
        {cadastradosNoQuadro > 0 && (
          <button type="button" onClick={() => onIr("quadro-presenca-aa")} className="text-[13px] font-bold text-acc underline underline-offset-[3px]">
            + {formatInt(cadastradosNoQuadro)} {cadastradosNoQuadro === 1 ? "cadastrado" : "cadastrados"} sem anúncio — ver quadro Disponíveis
          </button>
        )}
        <span className="flex-1" />
        <label className="inline-flex h-[34px] items-center gap-1.5 rounded-controle border border-line2 bg-[var(--bg-surface)] px-2.5 text-[var(--text-muted)]">
          <Search className="size-4" aria-hidden="true" />
          <input
            value={busca}
            onChange={(e) => onBusca(e.target.value)}
            placeholder="Buscar placa"
            aria-label="Buscar placa"
            className="w-[110px] bg-transparent uppercase text-[var(--text-strong)] outline-none placeholder:normal-case"
          />
        </label>
        {onColunas && (
          <SegmentedToggle<Visao>
            opcoes={[
              { valor: "hoje", label: "Colunas de hoje" },
              { valor: "completa", label: "Completa" },
            ]}
            valor={colunas}
            onChange={onColunas}
            ariaLabel="Colunas"
          />
        )}
      </div>

      <div className="rounded-xl border border-[var(--border-soft)] bg-[var(--bg-surface)] p-4">
        {resultado.resumo.nao_encontrados > 0 && (
          <p className="mb-3 flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            <HelpCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            Carro não encontrado pode ser divergência de cadastro (placa diferente entre sistemas) ou
            atraso de sincronização — confira manualmente antes de agir.
          </p>
        )}

        {itens.length === 0 ? (
          <p className="py-4 text-center text-sm text-[var(--text-muted)]">
            Nenhuma linha com este status.
          </p>
        ) : (
          <>
            <div className="overflow-x-auto max-sm:hidden">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-soft)] text-left text-[11px] uppercase tracking-wide text-[var(--text-muted)]">
                    <th className={TH}>Placa</th>
                    <th className={TH}>Loja</th>
                    <th className={TH}>Marca / Modelo</th>
                    <th className={TH}>Status</th>
                    <th className={TH}>Detalhe da venda</th>
                    {completa && (
                      <>
                        <th className={cn(TH_NOVA, "border-l-2 border-line2 pl-2")}>Situação no Auto Avaliar</th>
                        <th className={cn(TH_NOVA, "text-right")}>{botaoOrdem("dias", "Dias no AA")}</th>
                        <th className={cn(TH_NOVA, "text-right")}>{botaoOrdem("vis7", `Visualizações ${janela}d`)}</th>
                        <th className={TH_NOVA}>Ofertas · maior (% do Mín.)</th>
                        <th className={cn(TH_NOVA, "text-right")}>Mínimo</th>
                        <th className={cn(TH_NOVA, "text-right")}>Compre por</th>
                        <th className={cn(TH_NOVA, "text-right")}>FIPE</th>
                        <th className={TH_NOVA}>Validade</th>
                        <th className={TH_NOVA}>Alertas</th>
                        <th className={TH_NOVA}>Histórico</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {itens.map((item) => {
                    const p = placaDe(item);
                    const v7 = vis7(p);
                    return (
                      <tr
                        key={`${item.entrada.linha}-${item.entrada.placa_norm}`}
                        className="border-b border-[var(--border-soft)] last:border-0"
                      >
                        <td className="py-1.5 pr-2 font-mono font-semibold text-[var(--text-strong)]">
                          {item.entrada.placa_raw || item.entrada.placa_norm || "—"}
                        </td>
                        <td className="max-w-[12rem] truncate py-1.5 pr-2 text-[var(--text-muted)]">
                          {item.entrada.loja || "—"}
                        </td>
                        <td className="max-w-[16rem] truncate py-1.5 pr-2 text-[var(--text-body)]">
                          {[item.entrada.marca, item.entrada.modelo].filter(Boolean).join(" ") || "—"}
                        </td>
                        <td className="py-1.5 pr-2">
                          <span
                            className={cn(
                              "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold",
                              BADGE_STATUS[item.status],
                            )}
                          >
                            {ROTULO_STATUS_CONFERENCIA[item.status]}
                          </span>
                        </td>
                        <td className="py-1.5 pr-2 text-[var(--text-body)]">
                          <DetalheVenda item={item} />
                        </td>
                        {completa && p && (
                          <>
                            <td className="whitespace-nowrap border-l-2 border-line2 py-1.5 pl-2 pr-2">
                              <SituacaoChip anuncio={p.atual} />
                            </td>
                            <td className="py-1.5 pr-2 text-right tabular-nums">{p.atual.dias_no_auto_avaliar ?? "—"}</td>
                            <td className="py-1.5 pr-2 text-right tabular-nums">
                              {v7 === null ? (
                                <span className="text-[var(--text-subtle)]">—</span>
                              ) : v7 === 0 ? (
                                <span className="font-bold text-warn">0</span>
                              ) : (
                                formatInt(v7)
                              )}
                            </td>
                            <td className="whitespace-nowrap py-1.5 pr-2">
                              <Ofertas anuncio={p.atual} semResultados={semResultados} />
                            </td>
                            <td className="whitespace-nowrap py-1.5 pr-2 text-right tabular-nums">{reais(p.atual.minimo)}</td>
                            <td className="whitespace-nowrap py-1.5 pr-2 text-right tabular-nums">
                              {p.atual.compre_por === null ? <StatusChip tom="erro">vazio</StatusChip> : formatBRL(p.atual.compre_por)}
                            </td>
                            <td className="whitespace-nowrap py-1.5 pr-2 text-right tabular-nums text-[var(--text-muted)]">{reais(p.atual.fipe)}</td>
                            <td className="whitespace-nowrap py-1.5 pr-2 text-[var(--text-muted)]">{dataHoraCurta(p.atual.validade)}</td>
                            <td className="py-1.5 pr-2">
                              <SelosAlerta alertas={visao?.alertasPorPlaca.get(p.placa_norm) ?? []} />
                            </td>
                            <td className="py-1.5 pr-2">
                              <button
                                type="button"
                                onClick={() => onHistorico(p.placa_norm)}
                                aria-label={`Histórico de preço de ${p.placa_raw}`}
                                className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-line2 bg-[var(--bg-surface)] px-2 py-[3px] text-xs font-semibold text-acc hover:bg-surf2"
                              >
                                <History className="size-3.5" aria-hidden="true" /> {p.republicacoes} ·{" "}
                                {p.transicoes.length} {p.transicoes.length === 1 ? "mudança" : "mudanças"}
                              </button>
                            </td>
                          </>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <ul className="sm:hidden">
              {itens.map((item) => {
                const p = placaDe(item);
                return (
                  <li key={`${item.entrada.linha}-${item.entrada.placa_norm}`} className="border-b border-line last:border-0">
                    <button
                      type="button"
                      disabled={!p}
                      onClick={() => p && onHistorico(p.placa_norm)}
                      className="block w-full py-3 text-left"
                    >
                      <span className="flex items-center gap-2">
                        <span className="font-mono text-[14px] font-extrabold text-[var(--text-strong)]">
                          {item.entrada.placa_raw || item.entrada.placa_norm || "—"}
                        </span>
                        <span className={cn("inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold", BADGE_STATUS[item.status])}>
                          {ROTULO_STATUS_CONFERENCIA[item.status]}
                        </span>
                        <span className="flex-1" />
                        {p && <SituacaoChip anuncio={p.atual} />}
                      </span>
                      <span className="mt-0.5 block text-[12.5px] text-[var(--text-muted)]">
                        {[item.entrada.marca, item.entrada.modelo].filter(Boolean).join(" ") || "—"} · {item.entrada.loja || "—"}
                      </span>
                      {item.status === "vendido" && (
                        <span className="block text-[12.5px] text-[var(--text-muted)]">
                          <DetalheVenda item={item} />
                        </span>
                      )}
                      {p && (
                        <>
                          <span className="mt-2 grid grid-cols-3 gap-x-2.5 gap-y-1 text-xs">
                            <CampoMobile rotulo="Dias" valor={p.atual.dias_no_auto_avaliar ?? "—"} />
                            <CampoMobile rotulo={`Vis. ${janela}d`} valor={vis7(p) ?? "—"} />
                            <CampoMobile rotulo="Ofertas" valor={p.atual.qtd_ofertas ?? "—"} />
                            <CampoMobile rotulo="Mínimo" valor={reais(p.atual.minimo)} />
                            <CampoMobile
                              rotulo="Compre por"
                              valor={p.atual.compre_por === null ? <b className="text-neg">vazio</b> : formatBRL(p.atual.compre_por)}
                            />
                            <CampoMobile rotulo="FIPE" valor={reais(p.atual.fipe)} />
                          </span>
                          {(visao?.alertasPorPlaca.get(p.placa_norm) ?? []).length > 0 && (
                            <span className="mt-2 block">
                              <SelosAlerta alertas={visao?.alertasPorPlaca.get(p.placa_norm) ?? []} />
                            </span>
                          )}
                        </>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}

        {completa && (
          <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 border-t border-line pt-2.5 text-xs text-[var(--text-muted)]">
            <span>Linha = placa, pelo anúncio mais recente.</span>
            <span>&quot;Dias no AA&quot; é a contagem do portal, não o Dias em estoque do NBS.</span>
            <span>Validade é só informativa (não gera alerta).</span>
            <span>Mais colunas (Web, AAV, lojas que visualizaram, Compra (portal)) no histórico da placa.</span>
          </p>
        )}
      </div>
    </div>
  );
}

function CampoMobile({ rotulo, valor }: { rotulo: string; valor: React.ReactNode }) {
  return (
    <span>
      <span className="block text-[10.5px] font-bold uppercase tracking-[0.04em] text-[var(--text-muted)]">{rotulo}</span>
      {valor}
    </span>
  );
}

function Ofertas({ anuncio, semResultados }: { anuncio: AnuncioLido; semResultados: boolean }) {
  if (semResultados || anuncio.qtd_ofertas === null) return <span className="text-[var(--text-subtle)]">—</span>;
  if (anuncio.qtd_ofertas === 0) return <span className="text-[var(--text-subtle)]">0</span>;
  const pct = percentualDoMinimo(anuncio.maior_oferta, anuncio.minimo);
  return (
    <span>
      {anuncio.qtd_ofertas} · {reais(anuncio.maior_oferta)}{" "}
      {pct !== null && <span className={cn("text-[11px] font-bold", pct >= 100 ? "text-pos" : "text-warn")}>{pct}%</span>}
    </span>
  );
}
