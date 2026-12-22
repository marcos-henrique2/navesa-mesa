"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { AlertCircle, ChevronLeft, ChevronRight, FileSpreadsheet, Loader2, RefreshCw } from "lucide-react";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { PageHeader } from "@/components/AppShell";
import { showErrorToast, showInfoToast, showSuccessToast } from "@/components/ui/Toast";
import { Tooltip } from "@/components/ui/Tooltip";
import { SkeletonBar, SkeletonCard } from "@/components/ui/Skeleton";
import { Tabs, type TabItem } from "@/components/ui/Tabs";
import { TabsRolaveis } from "@/components/ui/TabsRolaveis";
import { SyncIndicator } from "@/components/vendas-matriz/SyncIndicator";
import { BlocoKpis } from "@/components/vendas-matriz/BlocoKpis";
import { BlocoOrigem } from "@/components/vendas-matriz/BlocoOrigem";
import { BlocoCompradores } from "@/components/vendas-matriz/BlocoCompradores";
import { BlocoReconciliacao } from "@/components/vendas-matriz/BlocoReconciliacao";
import { AbaVendas } from "@/components/vendas-matriz/AbaVendas";
import { PlayPlanReferencia } from "@/components/vendas-matriz/PlayPlanReferencia";
import { EstadoVazioMes, type AoFiltrarVendas } from "@/components/vendas-matriz/comum";
import type { EstadoAno } from "@/components/vendas-matriz/AbaVendedores";
import { mesAnoCurto, mesCurto, nomeMesAno, nomeMesAnoCapitalizado, type ContextoComparacao } from "@/components/vendas-matriz/formato";
import { COD_EMPRESA_MATRIZ, nomeMesExtenso, type LinhaVendaMatriz } from "@/lib/export/vendas-matriz/tipos";
import { COD_EMPRESA_PADRAO, comLojaNaUrl, lerLojaUrl, lojasComVendaNoAno, nomeLojaPainel, type LojaPainel } from "@/lib/export/vendas-matriz/lojas-painel";
import { useLojasCadastro } from "@/lib/store/lojas-cadastro";
import { isLojaIgnorada } from "@/lib/config/lojas-ignoradas";
import {
  carregarBaseVendasMatriz,
  coletarPainelMatriz,
  montarLinhasAno,
  type BaseVendasMatriz,
} from "@/lib/export/vendas-matriz/coletar-dados";
import { resumirPainelMatriz, type PainelMatriz } from "@/lib/export/vendas-matriz/resumir-painel";
import type { ChaveDegrau } from "@/lib/export/vendas-matriz/graficos-painel";
import {
  FILTROS_VAZIOS,
  escreverEstadoUrl,
  lerEstadoUrl,
  type AbaPainel,
  type EstadoUrlPainel,
  type FiltrosVendas,
} from "@/lib/export/vendas-matriz/filtrar-vendas";
import { hojeLocal } from "@/lib/utils/data-local";
import { cn, formatInt } from "@/lib/utils";
import { Botao } from "@/components/ui/Botao";
import { StatusChip } from "@/components/ui/StatusChip";
import { usePrimeiraVisita } from "@/lib/hooks/useNumeroRolando";
import { BarraRecorte } from "@/components/vendas-matriz/BarraRecorte";
import type { ContextoGaveta, VistaGaveta } from "@/components/vendas-matriz/GavetaVendasMatriz";
import {
  comRecorteNaUrl,
  filtrarRapido,
  filtroVendasComRecorte,
  lerRecorteUrl,
  recorteAtivo,
  type RecorteRapido,
} from "@/lib/export/vendas-matriz/filtro-rapido";

// Recharts só carrega quando a aba que usa gráfico é aberta.
function SkeletonAba({ cards = 2 }: { cards?: number }) {
  return (
    <div aria-busy="true" className="space-y-4">
      {Array.from({ length: cards }, (_, i) => (
        <div key={i} className="h-72 rounded-superficie border border-line bg-[var(--bg-surface)] p-5">
          <SkeletonBar w="30%" delay={i * 80} />
          <div className="mt-4">
            <SkeletonBar h="h-52" delay={i * 80 + 60} />
          </div>
        </div>
      ))}
    </div>
  );
}
const AbaEvolucao = dynamic(() => import("@/components/vendas-matriz/AbaEvolucao").then((m) => m.AbaEvolucao), {
  ssr: false,
  loading: () => <SkeletonAba />,
});
const AbaVendedores = dynamic(() => import("@/components/vendas-matriz/AbaVendedores").then((m) => m.AbaVendedores), {
  ssr: false,
  loading: () => <SkeletonAba />,
});
// Gráficos interativos do Resumo (kit SVG) e a gaveta: chunks próprios, fora do carregamento inicial.
const BlocoPonte = dynamic(() => import("@/components/vendas-matriz/GraficosResumo").then((m) => m.BlocoPonte), {
  ssr: false,
  loading: () => <SkeletonAba cards={1} />,
});
const BlocoLucroPrejuizo = dynamic(() => import("@/components/vendas-matriz/GraficosResumo").then((m) => m.BlocoLucroPrejuizo), {
  ssr: false,
  loading: () => <SkeletonAba cards={1} />,
});
const GavetaVendasMatriz = dynamic(() => import("@/components/vendas-matriz/GavetaVendasMatriz").then((m) => m.GavetaVendasMatriz), { ssr: false });
const AbaMargens = dynamic(() => import("@/components/vendas-matriz/AbaMargens").then((m) => m.AbaMargens), {
  ssr: false,
  loading: () => <SkeletonAba />,
});

/** A base (vendas do grupo + custos + FIPE) é reaproveitada entre trocas de mês por até 5 min. */
const VALIDADE_BASE_MS = 5 * 60 * 1000;

const ID_TABS = "painel-matriz";
const ID_TABS_LOJA = "painel-loja";

function parseMesAno(v: string): { mes: number; ano: number } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(v);
  if (!m) return null;
  const mes = Number(m[2]);
  if (mes < 1 || mes > 12) return null;
  return { mes, ano: Number(m[1]) };
}

function paraMesAno(mes: number, ano: number): string {
  return `${ano}-${String(mes).padStart(2, "0")}`;
}

function deslocarMes(v: string, delta: 1 | -1): string {
  const p = parseMesAno(v);
  if (!p) return v;
  const idx = p.ano * 12 + (p.mes - 1) + delta;
  return paraMesAno((idx % 12) + 1, Math.floor(idx / 12));
}

function contextoDe(p: PainelMatriz): ContextoComparacao {
  const { mes, ano } = p.corte.mesAnterior;
  return {
    rotuloBase: p.corte.parcial ? `1–${p.corte.diaFimAnterior} ${mesCurto(mes, ano)}` : mesAnoCurto(mes, ano),
    semBaseMes: p.anterior.total.qtd === 0,
    nomeMesAnterior: nomeMesAno(mes, ano),
    recorteAnterior: p.corte.parcial ? `1–${p.corte.diaFimAnterior} ${mesCurto(mes, ano)}` : nomeMesAno(mes, ano),
  };
}

/** Base em cache: `em` = instante em que a carga terminou (`null` enquanto a promise está em andamento). */
type CacheBase = { promise: Promise<BaseVendasMatriz>; em: number | null; tentativa: number };

function baseExpirada(c: CacheBase | null, tentativa: number): boolean {
  if (c == null || c.tentativa !== tentativa) return true;
  return c.em != null && Date.now() - c.em >= VALIDADE_BASE_MS;
}

/**
 * Devolve a base válida (ou a carga já em andamento — nunca duas cargas paralelas) ou
 * dispara uma nova. `aoCarregar` recebe o instante da carga concluída.
 */
function obterBase(ref: { current: CacheBase | null }, tentativa: number, aoCarregar: (em: number) => void): Promise<BaseVendasMatriz> {
  const c = ref.current;
  if (c && !baseExpirada(c, tentativa)) return c.promise;
  const promise = carregarBaseVendasMatriz();
  const entrada: CacheBase = { promise, em: null, tentativa };
  ref.current = entrada;
  promise.then(
    () => {
      entrada.em = Date.now();
      aoCarregar(entrada.em);
    },
    () => {
      if (ref.current === entrada) ref.current = null;
    },
  );
  return promise;
}

/**
 * Linhas do ano por base: a MESMA política de validade da base (5 min) — quando a base é
 * recarregada vira outro objeto e as linhas do ano são remontadas a partir dela. Uma
 * promise por (base, loja, ano): nunca duas buscas de origem paralelas pro mesmo ano da loja.
 */
type CacheAno = WeakMap<BaseVendasMatriz, Map<string, Promise<LinhaVendaMatriz[]>>>;

function obterLinhasAno(cache: CacheAno, base: BaseVendasMatriz, codEmpresa: number, ano: number): Promise<LinhaVendaMatriz[]> {
  let porAno = cache.get(base);
  if (!porAno) {
    porAno = new Map();
    cache.set(base, porAno);
  }
  const chave = `${codEmpresa}:${ano}`;
  const existente = porAno.get(chave);
  if (existente) return existente;
  const anos = porAno;
  // Até dezembro: meses futuros não têm venda; uma busca serve qualquer mês selecionado do ano.
  const promise = montarLinhasAno(base, codEmpresa, ano, 12);
  anos.set(chave, promise);
  promise.catch(() => {
    if (anos.get(chave) === promise) anos.delete(chave);
  });
  return promise;
}

type DadosMes = { painel: PainelMatriz; linhasMes: LinhaVendaMatriz[]; linhasMesAnterior: LinhaVendaMatriz[] };

async function montarDadosMes(base: BaseVendasMatriz, codEmpresa: number, mes: number, ano: number): Promise<DadosMes> {
  const input = { codEmpresa, mes, ano };
  const { linhasMes, linhasMesAnterior } = await coletarPainelMatriz(base, input);
  return { painel: resumirPainelMatriz({ ...input, linhasMes, linhasMesAnterior, hoje: hojeLocal() }), linhasMes, linhasMesAnterior };
}

type Resultado = { chave: string; dados: DadosMes } | { chave: string; erro: string };
type ResultadoAno = { chave: string; estado: EstadoAno };

const ROTULOS_ABA: Record<AbaPainel, string> = {
  resumo: "Resumo",
  evolucao: "Evolução",
  vendedores: "Vendedores",
  margens: "Margens",
  vendas: "Vendas",
  playplan: "Play Plan",
};

export function PainelVendasMatriz() {
  const mesMax = hojeLocal().slice(0, 7);
  const searchParams = useSearchParams();
  const estadoUrl = useMemo(() => lerEstadoUrl(new URLSearchParams(searchParams.toString())), [searchParams]);
  const mesAno = estadoUrl.mes != null && estadoUrl.mes <= mesMax ? estadoUrl.mes : mesMax; // "YYYY-MM"
  const filtros = estadoUrl.filtros;
  const recorte = useMemo(() => lerRecorteUrl(new URLSearchParams(searchParams.toString())), [searchParams]);
  // Loja escolhida nas abas de cima (`?loja=`); sem ela, a Matriz. O painel inteiro segue esta loja.
  const codEmpresa = useMemo(() => lerLojaUrl(new URLSearchParams(searchParams.toString())) ?? COD_EMPRESA_PADRAO, [searchParams]);
  // Play Plan é a tabela de prêmio da Matriz: nas outras lojas a aba some (URL antiga cai no Resumo).
  const temPlayPlan = codEmpresa === COD_EMPRESA_MATRIZ;
  const aba: AbaPainel = estadoUrl.aba === "playplan" && !temPlayPlan ? "resumo" : estadoUrl.aba;
  const lojasCadastro = useLojasCadastro();
  const primeiraVisita = usePrimeiraVisita("vendas-matriz");

  const [tentativa, setTentativa] = useState(0);
  const [tentativaAno, setTentativaAno] = useState(0);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  /** Último mês carregado, com a loja dele: só serve de "carregando…" na MESMA loja. */
  const [ultimo, setUltimo] = useState<{ codEmpresa: number; dados: DadosMes } | null>(null);
  const [resultadoAno, setResultadoAno] = useState<ResultadoAno | null>(null);
  const [gerando, setGerando] = useState(false);
  /** Incrementa quando a base expira (aba volta ao foco) → recarrega base + painel. */
  const [recarga, setRecarga] = useState(0);
  const [baseCarregadaEm, setBaseCarregadaEm] = useState<number | null>(null);
  /** Base da tela (todas as lojas) — de onde sai a lista de abas de loja. */
  const [baseAtual, setBaseAtual] = useState<BaseVendasMatriz | null>(null);
  // Cadastro → nome que veio com as vendas → "Loja N" (fora do DataGate o cadastro pode ter só a semente).
  const nomeLoja = nomeLojaPainel(codEmpresa, lojasCadastro, baseAtual?.nomePorCodEmpresa);
  const [focoVendas, setFocoVendas] = useState(0);
  const [painelFocavel, setPainelFocavel] = useState(false);
  const baseRef = useRef<CacheBase | null>(null);
  const cacheAnoRef = useRef<CacheAno>(new WeakMap());
  const [pilhaGaveta, setPilhaGaveta] = useState<VistaGaveta[]>([]);
  const [gavetaAberta, setGavetaAberta] = useState(false);

  const chave = `${codEmpresa}#${mesAno}#${tentativa}#${recarga}`;
  const sel = parseMesAno(mesAno);
  const precisaAno = aba === "evolucao" || aba === "vendedores";
  const chaveAno = sel ? `${codEmpresa}#${sel.ano}#${tentativa}#${tentativaAno}#${recarga}` : "";

  // ─── URL = fonte única de mês, aba e filtros (replace pra ajuste, push pra cross-filter) ───
  const navegar = useCallback(
    (novo: Partial<EstadoUrlPainel> & { recorte?: RecorteRapido; loja?: number }, modo: "push" | "replace") => {
      const { recorte: novoRecorte, loja: novaLoja, ...resto } = novo;
      const prox: EstadoUrlPainel = { mes: mesAno === mesMax ? null : mesAno, aba, filtros, ...resto };
      // Cross-filter (push) grava SEMPRE o mês: o link "PJ de outubro" não pode abrir novembro.
      // Ajustes (replace) omitem o mês corrente pra a URL "sem mês" continuar = mês corrente.
      if (modo === "push") prox.mes = prox.mes ?? mesAno;
      else if (prox.mes === mesMax) prox.mes = null;
      // O recorte (filtro rápido) fica na URL junto, em chaves próprias (rv/ro).
      // A loja vai na frente (`?loja=31&mes=…`); a Matriz não aparece na URL.
      const url = `${window.location.pathname}${comLojaNaUrl(comRecorteNaUrl(escreverEstadoUrl(prox), novoRecorte ?? recorte), novaLoja ?? codEmpresa)}`;
      if (modo === "push") window.history.pushState(null, "", url);
      else window.history.replaceState(null, "", url);
    },
    [mesAno, mesMax, aba, filtros, recorte, codEmpresa],
  );

  useEffect(() => {
    const alvo = parseMesAno(mesAno);
    if (!alvo) return;
    let vivo = true;
    const chaveAtual = `${codEmpresa}#${mesAno}#${tentativa}#${recarga}`;
    (async () => {
      try {
        const base = await obterBase(baseRef, tentativa, setBaseCarregadaEm);
        if (vivo) setBaseAtual(base);
        const dados = await montarDadosMes(base, codEmpresa, alvo.mes, alvo.ano);
        if (!vivo) return;
        setResultado({ chave: chaveAtual, dados });
        setUltimo({ codEmpresa, dados });
      } catch (err) {
        if (!vivo) return;
        setResultado({ chave: chaveAtual, erro: err instanceof Error ? err.message : String(err) });
      }
    })();
    return () => {
      vivo = false;
    };
  }, [codEmpresa, mesAno, tentativa, recarga]);

  // Linhas do ano (evolução mês a mês e médias de vendedor) — só quando uma aba precisa.
  const anoSel = sel?.ano ?? null;
  useEffect(() => {
    if (!precisaAno || anoSel == null) return;
    let vivo = true;
    const ano = anoSel;
    const chaveAtual = chaveAno;
    (async () => {
      try {
        const base = await obterBase(baseRef, tentativa, setBaseCarregadaEm);
        const linhasAno = await obterLinhasAno(cacheAnoRef.current, base, codEmpresa, ano);
        if (vivo) setResultadoAno({ chave: chaveAtual, estado: { status: "ok", linhasAno } });
      } catch (err) {
        if (vivo) setResultadoAno({ chave: chaveAtual, estado: { status: "erro", mensagem: err instanceof Error ? err.message : String(err) } });
      }
    })();
    return () => {
      vivo = false;
    };
  }, [precisaAno, anoSel, chaveAno, tentativa, codEmpresa]);

  // Voltou pra aba depois de >5 min: recarrega (dado velho nunca fica na tela sem aviso).
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "visible" && baseRef.current?.em != null && baseExpirada(baseRef.current, tentativa)) {
        setRecarga((r) => r + 1);
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [tentativa]);

  const atualizado = resultado?.chave === chave ? resultado : null;
  const carregando = atualizado == null;
  // Enquanto carrega, mostra o último mês SÓ se for da mesma loja (trocar de loja não exibe a anterior).
  const ultimoDaLoja = ultimo?.codEmpresa === codEmpresa ? ultimo.dados : null;
  const exibido = atualizado && "dados" in atualizado ? atualizado.dados : carregando ? ultimoDaLoja : null;
  const painelExibido = exibido?.painel ?? null;
  const vazio = atualizado != null && "dados" in atualizado && atualizado.dados.painel.atual.total.qtd === 0;
  const estadoAno: EstadoAno = useMemo(
    () => (resultadoAno?.chave === chaveAno ? resultadoAno.estado : { status: "carregando" }),
    [resultadoAno, chaveAno],
  );

  // ─── Filtro rápido: só escolhe linhas; os números saem das MESMAS contas (recorte vazio = mesmos objetos) ───
  const comRecorte = recorteAtivo(recorte);
  const exibidoRecorte = useMemo((): DadosMes | null => {
    if (exibido == null || !comRecorte) return exibido;
    const { painel } = exibido;
    const linhasMes = filtrarRapido(exibido.linhasMes, recorte, codEmpresa);
    const linhasMesAnterior = filtrarRapido(exibido.linhasMesAnterior, recorte, codEmpresa);
    return {
      linhasMes,
      linhasMesAnterior,
      painel: resumirPainelMatriz({ codEmpresa, mes: painel.mes, ano: painel.ano, linhasMes, linhasMesAnterior, hoje: hojeLocal() }),
    };
  }, [exibido, comRecorte, recorte, codEmpresa]);
  const estadoAnoRecorte = useMemo(
    (): EstadoAno =>
      estadoAno.status === "ok" && comRecorte ? { status: "ok", linhasAno: filtrarRapido(estadoAno.linhasAno, recorte, codEmpresa) } : estadoAno,
    [estadoAno, comRecorte, recorte, codEmpresa],
  );
  const onRecorte = useCallback((r: RecorteRapido) => navegar({ recorte: r }, "replace"), [navegar]);

  // ─── Gaveta (conta do carro, degrau da ponte, painel do vendedor) ───
  const abrirGaveta = useCallback((v: VistaGaveta) => {
    setPilhaGaveta([v]);
    setGavetaAberta(true);
  }, []);
  const empilharGaveta = useCallback((v: VistaGaveta) => setPilhaGaveta((p) => [...p, v]), []);
  const voltarGaveta = useCallback(() => setPilhaGaveta((p) => (p.length > 1 ? p.slice(0, -1) : p)), []);
  // Mantém o conteúdo enquanto desliza para fora; a próxima abertura troca a pilha.
  const fecharGaveta = useCallback(() => setGavetaAberta(false), []);

  const selecionarMes = useCallback(
    (v: string) => {
      if (!parseMesAno(v) || v > mesMax) return;
      // Trocar de mês mantém os filtros e limpa só o dia.
      navegar({ mes: v, filtros: { ...filtros, dia: null } }, "replace");
    },
    [mesMax, navegar, filtros],
  );

  const trocarAba = (id: AbaPainel, viaTeclado: boolean) => {
    setPainelFocavel(viaTeclado);
    // Voltar à aba Vendas pela tablist não deve rolar/focar a lista (isso é só do cross-filter).
    setFocoVendas(0);
    navegar({ aba: id }, "replace");
  };

  // Trocar de loja mantém mês e aba; filtros e recorte (vendedor/origem) são da loja anterior e saem.
  const trocarLoja = (id: string) => {
    const cod = Number(id);
    if (cod === codEmpresa) return;
    setFocoVendas(0);
    setGavetaAberta(false);
    navegar(
      {
        loja: cod,
        aba: aba === "playplan" && cod !== COD_EMPRESA_MATRIZ ? "resumo" : aba,
        filtros: FILTROS_VAZIOS,
        recorte: { vendedor: null, origem: null },
      },
      "replace",
    );
  };

  const onFiltrar: AoFiltrarVendas = useCallback(
    (f) => {
      // No recorte, o "Ver vendas" de um card leva o recorte junto: a lista devolve a quantidade do card.
      navegar({ aba: "vendas", filtros: { ...FILTROS_VAZIOS, ...filtroVendasComRecorte(recorte, f) } }, "push");
      setFocoVendas((n) => n + 1);
      setGavetaAberta(false);
    },
    [navegar, recorte],
  );
  const onFiltrosVendas = useCallback((f: FiltrosVendas) => navegar({ filtros: f }, "replace"), [navegar]);

  const onSelecionarMesDoAno = (mes: number) => {
    if (!sel) return;
    const anterior = mesAno;
    const destino = paraMesAno(mes, sel.ano);
    selecionarMes(destino);
    const p = parseMesAno(anterior);
    showInfoToast(`Mostrando ${nomeMesAno(mes, sel.ano)}`, {
      duracaoMs: 7000,
      acao: p ? { label: `Voltar para ${nomeMesAno(p.mes, p.ano).split("/")[0]}`, onClick: () => selecionarMes(anterior) } : undefined,
    });
  };

  const handleGerar = async () => {
    if (gerando || !sel) return;
    setGerando(true);
    try {
      // Base expirada: recarrega a base e gera o Excel dela; o painel é redesenhado pelo
      // effect (setRecarga), que pega a MESMA base nova do cache.
      const expirada = baseExpirada(baseRef.current, tentativa);
      const base = await obterBase(baseRef, tentativa, setBaseCarregadaEm);
      if (expirada) setRecarga((r) => r + 1);
      const { baixarVendasMatrizWorkbook } = await import("@/lib/export/vendas-matriz/gerar-workbook");
      await baixarVendasMatrizWorkbook({ codEmpresa, mes: sel.mes, ano: sel.ano, nomeLoja }, base);
      showSuccessToast(`Relatório de ${nomeMesExtenso(sel.mes)}/${sel.ano} gerado.`);
    } catch (err) {
      showErrorToast(`Erro ao gerar relatório: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setGerando(false);
    }
  };

  const nomeSel = sel ? nomeMesAno(sel.mes, sel.ano) : "";
  const tooltipExcel = vazio
    ? "Sem vendas no mês para gerar o relatório"
    : sel
      ? `Baixa o relatório completo de ${nomeMesAnoCapitalizado(sel.mes, sel.ano)} com todas as abas e fórmulas — para a contabilidade.`
      : "";


  const acoes = (
    <div className="flex flex-wrap items-center gap-2">
      {carregando && ultimoDaLoja && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none text-[var(--text-muted)]" aria-label="Carregando mês selecionado" />}
      <Botao tamanho="sm" className="w-[34px] px-0" aria-label="Mês anterior" onClick={() => selecionarMes(deslocarMes(mesAno, -1))}>
        <ChevronLeft />
      </Botao>
      <input
        type="month"
        value={mesAno}
        max={mesMax}
        aria-label="Mês de referência"
        onChange={(e) => selecionarMes(e.target.value)}
        className="h-[34px] rounded-controle border border-line2 bg-[var(--bg-surface)] px-3 text-apoio font-semibold text-[var(--text-strong)] focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acc"
      />
      <Botao tamanho="sm" className="w-[34px] px-0" aria-label="Próximo mês" disabled={mesAno >= mesMax} onClick={() => selecionarMes(deslocarMes(mesAno, 1))}>
        <ChevronRight />
      </Botao>
      {/* Um só ponto de foco: o Tooltip não vira botão em volta do botão; o texto vai em aria-describedby. */}
      <Tooltip content={tooltipExcel} side="bottom" focavel={false}>
        <Botao
          tamanho="sm"
          onClick={handleGerar}
          disabled={gerando || vazio}
          aria-label={gerando ? "Gerando relatório Excel (.xlsx)…" : "Baixar relatório Excel (.xlsx)"}
          aria-describedby="descricao-botao-excel"
        >
          {gerando ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : <FileSpreadsheet />}
          <span className="hidden sm:inline">{gerando ? "Gerando…" : "Excel (.xlsx)"}</span>
        </Botao>
      </Tooltip>
      <span id="descricao-botao-excel" className="sr-only">
        {tooltipExcel}
      </span>
    </div>
  );

  // Lojas com venda no ano do mês escolhido, da que mais vende pra que menos vende. A loja da
  // URL sempre aparece (mesmo sem venda no ano), pra a aba ativa existir.
  const lojasAno = useMemo((): LojaPainel[] => {
    if (baseAtual == null || anoSel == null) return [];
    return lojasComVendaNoAno(baseAtual.todasVendas, anoSel, (cod) => nomeLojaPainel(cod, lojasCadastro, baseAtual.nomePorCodEmpresa));
  }, [baseAtual, anoSel, lojasCadastro]);
  // Relatório customizado de vendas: as lojas do ano primeiro, depois as demais que já tiveram venda (sem as ignoradas).
  const lojasRelatorio = useMemo((): LojaPainel[] => {
    if (baseAtual == null) return lojasAno;
    const doAno = new Set(lojasAno.map((l) => l.cod));
    const outras = [...baseAtual.nomePorCodEmpresa.keys()]
      .filter((cod) => !doAno.has(cod) && !isLojaIgnorada(cod))
      .map((cod) => ({ cod, nome: nomeLojaPainel(cod, lojasCadastro, baseAtual.nomePorCodEmpresa), qtd: 0 }))
      .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
    return [...lojasAno, ...outras];
  }, [baseAtual, lojasAno, lojasCadastro]);
  const itensLojas: TabItem<string>[] = [
    ...lojasAno.map((l) => ({ id: String(l.cod), rotulo: l.nome, contador: formatInt(l.qtd) })),
    ...(lojasAno.some((l) => l.cod === codEmpresa) ? [] : [{ id: String(codEmpresa), rotulo: nomeLoja }]),
  ];

  const itensAbas: TabItem<AbaPainel>[] = (Object.keys(ROTULOS_ABA) as AbaPainel[]).filter((id) => id !== "playplan" || temPlayPlan).map((id) => ({
    id,
    rotulo: ROTULOS_ABA[id],
    // Contador da aba Vendas = total do mês (não o filtrado).
    contador: id === "vendas" && painelExibido ? formatInt(painelExibido.atual.total.qtd) : undefined,
  }));

  const erroMes = atualizado && "erro" in atualizado ? atualizado.erro : null;
  const vazioExibido = painelExibido != null && painelExibido.atual.total.qtd === 0;

  const conteudoAba = (): ReactNode => {
    if (aba === "playplan") return <PlayPlanReferencia />;
    if (erroMes != null) return <ErroCarregamento nomeMes={nomeSel} mensagem={erroMes} onRetry={() => setTentativa((t) => t + 1)} />;
    if (exibido == null || painelExibido == null || exibidoRecorte == null) return <CarregandoPainel nomeMes={nomeSel} aba={aba} />;
    // Vendas usa o mês inteiro (filtros próprios); as outras abas seguem o filtro rápido.
    const { painel, linhasMes, linhasMesAnterior } = aba === "vendas" ? exibido : exibidoRecorte;
    const vazioCard = (
      <EstadoVazioMes
        nomeMes={nomeMesAno(painel.mes, painel.ano)}
        nomeMesAnterior={nomeMesAno(painel.corte.mesAnterior.mes, painel.corte.mesAnterior.ano)}
        onVerAnterior={() => selecionarMes(paraMesAno(painel.corte.mesAnterior.mes, painel.corte.mesAnterior.ano))}
      />
    );
    if (aba === "evolucao") {
      return (
        <AbaEvolucao
          linhasMes={linhasMes}
          linhasMesAnterior={linhasMesAnterior}
          codEmpresa={codEmpresa}
          mes={painel.mes}
          ano={painel.ano}
          corte={painel.corte}
          atual={painel.atual.total}
          anterior={painel.anterior.total}
          hoje={hojeLocal()}
          estadoAno={estadoAnoRecorte}
          onRetryAno={() => setTentativaAno((t) => t + 1)}
          onFiltrar={onFiltrar}
          onSelecionarMes={onSelecionarMesDoAno}
        />
      );
    }
    if (vazioExibido) return vazioCard;
    if (comRecorte && linhasMes.length === 0 && aba !== "vendas") return <RecorteVazio onLimpar={() => onRecorte({ vendedor: null, origem: null })} />;
    if (aba === "vendedores") {
      return (
        <AbaVendedores
          linhasMes={linhasMes}
          ano={painel.ano}
          mes={painel.mes}
          parcial={painel.corte.parcial}
          estadoAno={estadoAnoRecorte}
          onRetryAno={() => setTentativaAno((t) => t + 1)}
          onFiltrar={onFiltrar}
          onAbrirVendedor={(chave) => abrirGaveta({ tipo: "vendedor", chave })}
        />
      );
    }
    if (aba === "margens") return <AbaMargens linhasMes={linhasMes} codEmpresa={codEmpresa} nomeLoja={nomeLoja} mes={painel.mes} ano={painel.ano} onFiltrar={onFiltrar} />;
    if (aba === "vendas") {
      return (
        <AbaVendas
          linhasMes={linhasMes}
          codEmpresa={codEmpresa}
          mes={painel.mes}
          ano={painel.ano}
          filtros={filtros}
          onFiltros={onFiltrosVendas}
          focoToken={focoVendas}
          onAbrirConta={(l) => abrirGaveta({ tipo: "conta", linha: l })}
          relatorio={{
            lojas: lojasRelatorio,
            nomeLoja: (cod) => nomeLojaPainel(cod, lojasCadastro, baseAtual?.nomePorCodEmpresa),
            carregarBase: () => obterBase(baseRef, tentativa, setBaseCarregadaEm),
          }}
        />
      );
    }
    return (
      <ConteudoResumo
        painel={painel}
        linhasMes={linhasMes}
        onFiltrar={onFiltrar}
        contarDoZero={primeiraVisita}
        onAbrirDegrau={(chave) => abrirGaveta({ tipo: "degrau", chave })}
        onAbrirConta={(l) => abrirGaveta({ tipo: "conta", linha: l })}
      />
    );
  };

  const mostraRecorte = aba !== "vendas" && aba !== "playplan" && erroMes == null && exibido != null && exibido.linhasMes.length > 0;
  const ctxGaveta: ContextoGaveta | null =
    exibido && exibidoRecorte
      ? {
          codEmpresa,
          nomeLoja,
          mes: exibido.painel.mes,
          ano: exibido.painel.ano,
          parcial: exibido.painel.corte.parcial,
          linhasRecorte: exibidoRecorte.linhasMes,
          recorteAtivo: comRecorte,
          linhasMes: exibido.linhasMes,
          estadoAno,
          onFiltrar,
        }
      : null;

  return (
    <>
      <PageHeader
        title="Vendas"
        subtitle={`${nomeLoja} · vendas de usados do mês, margens e canais`}
        contexto={baseCarregadaEm != null ? `dados carregados às ${format(baseCarregadaEm, "HH:mm", { locale: ptBR })}` : undefined}
        action={acoes}
      />

      {/* Só a aba Vendas usa a largura toda (tabela larga); as demais mantêm o max-w-7xl
          para gráficos de altura fixa e cards não esticarem em monitor largo. */}
      <div className={cn("space-y-4 px-4 py-6 sm:px-6", aba !== "vendas" && "mx-auto max-w-7xl")}>
        {/* Uma loja por vez; rola na horizontal (setas ‹ ›) quando não cabem todas. */}
        <div className="-mx-4 border-b border-line px-4 sm:-mx-6 sm:px-6">
          <TabsRolaveis
            itens={itensLojas}
            ativa={String(codEmpresa)}
            onChange={trocarLoja}
            ariaLabel="Loja"
            idBase={ID_TABS_LOJA}
            rotuloAnterior="Lojas anteriores"
            rotuloProximo="Próximas lojas"
          />
        </div>

        <div role="tabpanel" id={`${ID_TABS_LOJA}-painel-${codEmpresa}`} aria-labelledby={`${ID_TABS_LOJA}-tab-${codEmpresa}`} className="space-y-4">
        {/* Barra de contexto */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-[20px] font-bold tracking-[-0.01em] text-[var(--text-strong)]">
              {painelExibido ? nomeMesAnoCapitalizado(painelExibido.mes, painelExibido.ano) : sel ? nomeMesAnoCapitalizado(sel.mes, sel.ano) : ""}
            </h2>
            {painelExibido?.corte.parcial && painelExibido.corte.diaHoje != null && (
              <StatusChip tom="info" className="tabular-nums">
                Parcial até {String(painelExibido.corte.diaHoje).padStart(2, "0")}/{String(painelExibido.mes).padStart(2, "0")}
              </StatusChip>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {/* Consulta o sync_log no mount, a cada carga de base e a cada "Tentar de novo" — inclusive se a base falhar. */}
            <SyncIndicator recarga={`${tentativa}:${baseCarregadaEm ?? ""}`} />
          </div>
        </div>

        <div className="sticky top-0 z-30 -mx-4 border-b border-line bg-[var(--bg-app)] px-4 sm:-mx-6 sm:px-6">
          <Tabs itens={itensAbas} ativa={aba} onChange={trocarAba} ariaLabel="Seções do painel" idBase={ID_TABS} />
        </div>

        <div
          role="tabpanel"
          id={`${ID_TABS}-painel-${aba}`}
          aria-labelledby={`${ID_TABS}-tab-${aba}`}
          tabIndex={painelFocavel ? 0 : undefined}
          aria-busy={carregando && aba !== "playplan"}
          className={cn("space-y-6 pt-2 transition-opacity focus:outline-none", carregando && exibido != null && aba !== "playplan" && "opacity-60")}
        >
          {mostraRecorte && exibidoRecorte && (
            <BarraRecorte linhasMes={exibido.linhasMes} qtdRecorte={exibidoRecorte.linhasMes.length} recorte={recorte} onRecorte={onRecorte} />
          )}
          {conteudoAba()}
        </div>
        </div>
      </div>
      {/* Só monta depois da 1ª abertura: o HTML do servidor fica igual ao do navegador. */}
      {pilhaGaveta.length > 0 && ctxGaveta && (
        <GavetaVendasMatriz
          aberta={gavetaAberta}
          pilha={pilhaGaveta}
          ctx={ctxGaveta}
          onEmpilhar={empilharGaveta}
          onVoltar={voltarGaveta}
          onFechar={fecharGaveta}
        />
      )}
    </>
  );
}

function RecorteVazio({ onLimpar }: { onLimpar: () => void }) {
  return (
    <div className="rounded-superficie border border-line bg-[var(--bg-surface)] px-4 py-7 text-center">
      <h3 className="text-[15px] font-bold text-[var(--text-strong)]">Nenhuma venda neste recorte</h3>
      <p className="mt-1 text-apoio text-[var(--text-muted)]">Troque o vendedor ou a origem no filtro rápido acima.</p>
      <Botao tamanho="sm" className="mt-3" onClick={onLimpar}>
        Limpar recorte
      </Botao>
    </div>
  );
}

function ConteudoResumo({
  painel,
  linhasMes,
  onFiltrar,
  contarDoZero,
  onAbrirDegrau,
  onAbrirConta,
}: {
  painel: PainelMatriz;
  linhasMes: LinhaVendaMatriz[];
  onFiltrar: AoFiltrarVendas;
  contarDoZero: boolean;
  onAbrirDegrau: (chave: ChaveDegrau) => void;
  onAbrirConta: (l: LinhaVendaMatriz) => void;
}) {
  const ctx = contextoDe(painel);
  const { atual, anterior } = painel;
  return (
    <>
      <BlocoKpis atual={atual.total} anterior={anterior.total} ctx={ctx} onFiltrar={onFiltrar} contarDoZero={contarDoZero} />
      {atual.total.qtdComMargem > 0 && (
        <>
          <BlocoPonte linhas={linhasMes} onAbrirDegrau={onAbrirDegrau} />
          <BlocoLucroPrejuizo linhas={linhasMes} onAbrirConta={onAbrirConta} />
        </>
      )}
      <BlocoOrigem origem={atual.origem} total={atual.total} onFiltrar={onFiltrar} />
      <BlocoCompradores
        atual={atual.compradoresPainel}
        anterior={anterior.compradoresPainel}
        totalMes={atual.total.qtd}
        ctx={ctx}
        onFiltrar={onFiltrar}
      />
      <BlocoReconciliacao resumo={atual} onFiltrar={onFiltrar} />
    </>
  );
}

function CarregandoPainel({ nomeMes, aba }: { nomeMes: string; aba: AbaPainel }) {
  return (
    <div aria-busy="true" className="space-y-4">
      <p className="inline-flex items-center gap-2 text-sm text-[var(--text-muted)]" role="status">
        <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        Carregando vendas de {nomeMes}…
      </p>
      {aba === "resumo" ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <SkeletonCard key={i} delay={i * 80} />
            ))}
          </div>
          <SkeletonCard tall delay={320} />
          <div className="grid gap-4 sm:grid-cols-2">
            <SkeletonCard tall delay={400} />
            <SkeletonCard tall delay={480} />
          </div>
        </>
      ) : aba === "evolucao" ? (
        <SkeletonAba />
      ) : (
        <div className="space-y-2 rounded-superficie border border-line bg-[var(--bg-surface)] p-5">
          {Array.from({ length: aba === "margens" ? 14 : aba === "vendedores" ? 6 : 8 }, (_, i) => (
            <SkeletonBar key={i} h="h-5" delay={i * 40} />
          ))}
        </div>
      )}
    </div>
  );
}

/** Mesmo padrão visual do ErroDeCarregamento do DataGate. */
function ErroCarregamento({ nomeMes, mensagem, onRetry }: { nomeMes: string; mensagem: string; onRetry: () => void }) {
  return (
    <div className="mx-auto max-w-2xl" role="alert">
      <div className="rounded-superficie border border-neg/40 bg-negbg p-8 text-center">
        <div className="mx-auto mb-4 inline-flex h-14 w-14 items-center justify-center rounded-superficie bg-negbg text-neg">
          <AlertCircle className="h-7 w-7" aria-hidden="true" />
        </div>
        <h3 className="text-xl font-bold text-[var(--text-strong)]">Não consegui carregar as vendas de {nomeMes}</h3>
        <details className="mx-auto mt-3 max-w-md text-left">
          <summary className="cursor-pointer text-xs text-neg hover:underline">Detalhes técnicos</summary>
          <p className="mt-2 rounded-md bg-[var(--bg-surface)]/70 p-2 font-mono text-[11px] text-[var(--text-body)]">{mensagem}</p>
        </details>
        <Botao variante="primario" className="mt-6" onClick={onRetry}>
          <RefreshCw aria-hidden="true" /> Tentar de novo
        </Botao>
      </div>
    </div>
  );
}
