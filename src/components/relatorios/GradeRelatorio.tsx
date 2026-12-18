"use client";

/**
 * /relatorios/[id]: a grade viva. Colunas do estoque atualizam sozinhas (NBS/FIPE/AA); as
 * amarelas (preenchíveis) vários admins preenchem ao mesmo tempo, com trava otimista,
 * autoria e Realtime. Carros que saem vão para "Saíram" com os valores guardados.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Columns3,
  Download,
  EyeOff,
  FileText,
  History,
  MoreHorizontal,
  Plus,
  Printer,
  RotateCcw,
  Search,
} from "lucide-react";
import { cn, formatBRL } from "@/lib/utils";
import { useInventory, nomeOuCodigo } from "@/lib/store/inventory";
import { useFipeBatch } from "@/lib/fipe/useFipeBatch";
import { normalizarPlaca, placaCasa } from "@/lib/utils/placa";
import type { VeiculoParsed } from "@/lib/parsers/tipos-nbs";
import { getColuna, type VeiculoExportavel } from "@/lib/export/colunas-estoque";
import { COLUNA_RENAVAM, TEXTO_RENAVAM_INVALIDO, buscarRenavams, consultarRenavamSupabase, type RenavamInfo } from "@/lib/relatorios/renavam";
import { calcularCustoAA } from "@/lib/aa/custo-aa";
import { filtrarEstoque } from "@/lib/inventory/filtrar-estoque";
import { estadoFipe, mapaEstadoFipe, mapaFipeAntiga, mapaFipeConfirmada, montarLinha, type ApoioLinhas } from "@/lib/relatorios/linhas";
import {
  aplicarRanking,
  ariaSort,
  chaveOrdenacao,
  gravarOrdenacao,
  lerOrdenacao,
  ordenarPor,
  proximaOrdenacao,
  tipoPorFormato,
  type Ordenacao,
  type TipoOrdem,
  type ValorOrdem,
} from "@/lib/relatorios/ordenacao";
import { FipeReviewDrawer } from "@/components/veiculos/FipeReviewDrawer";
import { calcularMembros, selosEntrada, type Saiu } from "@/lib/relatorios/membros";
import {
  colunasPreenchiveis,
  colunasVisiveis,
  rotuloColuna,
  type ColunaSalva,
  type DefinicaoRelatorio,
  type FormatoPreenchivel,
} from "@/lib/relatorios/definicao";
import { descreverFiltroSalvo, filtroSalvoComoExtras, filtroSalvoParaFiltrosEstoque } from "@/lib/relatorios/filtro-salvo";
import { avisosDaLinha } from "@/lib/relatorios/avisos";
import { CELULA_VAZIA, formatarValor, manterOMeu, usarODela } from "@/lib/relatorios/celula";
import { iniciaisAutor, nomeAutor, quandoCurto } from "@/lib/relatorios/autoria";
import { baixarPdfSalvo, baixarXlsxSalvo, construirDefSalvo, imprimirSalvo, montarSalvo } from "@/lib/relatorios/exportar";
import { emLotes } from "@/lib/relatorios/duplicar";
import { definirCarro, duplicarRelatorio, excluirRelatorio, listarRelatorios, nomeUsuarioAtual } from "@/lib/relatorios/queries";
import { showErrorToast, showSuccessToast } from "@/components/ui/Toast";
import { SkeletonCard } from "@/components/ui/Skeleton";
import { chaveCelula, useRelatorio } from "./useRelatorio";
import { CelulaEditavel } from "./CelulaEditavel";
import { CelulaFipe } from "./CelulaFipe";
import { EditarColunasDialog } from "./EditarColunasDialog";
import { PainelHistorico } from "./PainelHistorico";
import { AdicionarCarroDialog, ConfigurarRelatorioDialog, ImportarAADialog, ImprimirDialog, type OpcoesImpressao } from "./DialogosRelatorio";
import { opcoesDoEstoque } from "./EditorFiltroSalvo";
import { Avatar, BTN, BTN_PERIGO, BTN_PRIM, Dialogo, Selo } from "./comum";

type Chip = "sem_preencher" | "mudou" | "custo_nbs" | "manuais" | "com_aviso";
const CHIPS: { k: Chip; l: string }[] = [
  { k: "sem_preencher", l: "Sem preencher" },
  { k: "mudou", l: "Mudou desde a visita" },
  { k: "custo_nbs", l: "Custo NBS" },
  { k: "manuais", l: "Manuais" },
  { k: "com_aviso", l: "Com aviso" },
];

const MOTIVO: Record<Saiu<VeiculoParsed>["motivo"], string> = {
  ocultado: "Ocultado",
  fora_do_estoque: "Saiu do estoque",
  fora_do_filtro: "Saiu do filtro",
};

const NUM = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });

function textoCatalogo(c: Extract<ColunaSalva, { tipo: "catalogo" }>, linha: VeiculoExportavel): string {
  const col = getColuna(c.key);
  if (!col) return "";
  const v = col.getValor(linha);
  if (v == null || v === "") return "—";
  if (typeof v === "number") {
    if (col.formato === "moeda") return formatBRL(v);
    if (col.formato === "km") return NUM.format(v);
    if (col.formato === "ano") return String(v);
    return NUM.format(v);
  }
  return v;
}

const numerico = (c: ColunaSalva) =>
  c.tipo === "preenchivel" ? c.formato !== "texto" : ["moeda", "numero", "km"].includes(getColuna(c.key)?.formato ?? "");

export function GradeRelatorio({ id }: { id: string }) {
  const router = useRouter();
  const { veiculos, lojas, isHydrated } = useInventory();
  const placasEstoque = useMemo(() => (isHydrated ? veiculos.map((v) => v.placa) : []), [veiculos, isHydrated]);
  const r = useRelatorio(id, placasEstoque);
  const { d, valorDe } = r;
  const fipeBatch = useFipeBatch();
  const [busca, setBusca] = useState("");
  const [chips, setChips] = useState<Set<Chip>>(new Set());
  const [dialogo, setDialogo] = useState<null | "adicionar" | "colunas" | "config" | "aa" | "imprimir" | "excluir">(null);
  const [historico, setHistorico] = useState(false);
  const [menu, setMenu] = useState(false);
  const [mostrarSairam, setMostrarSairam] = useState(true);
  const [fipeVeiculo, setFipeVeiculo] = useState<VeiculoParsed | null>(null);
  // Ordenação "como no Excel", guardada por relatório no navegador.
  const [ordenacao, setOrdenacao] = useState<Ordenacao>(() =>
    typeof window === "undefined" ? null : lerOrdenacao(window.localStorage.getItem(chaveOrdenacao(id))),
  );
  const [gatilhoOrdem, setGatilhoOrdem] = useState(0);

  const nomeLoja = useCallback((cod: number) => nomeOuCodigo(lojas, cod), [lojas]);
  const ctx = useMemo(() => ({ meuId: d.meuId, nomes: d.nomes }), [d.meuId, d.nomes]);
  // Quem digitou a FIPE manual (nome do perfil, senão e-mail da sessão).
  const autorFipe = useCallback(() => nomeUsuarioAtual(d.nomes), [d.nomes]);
  const def: DefinicaoRelatorio | null = d.leitura?.ok ? d.leitura.def : null;
  const filtroLeitura = d.leitura?.ok ? d.leitura.filtro : null;
  const filtro = filtroLeitura?.ok ? filtroLeitura.filtro : null;

  // RENAVAM (066, só admin no RLS): buscado em lote só quando a coluna está no relatório.
  // Não admin / 066 ausente / erro = mapa vazio e a coluna sai "—".
  const temRenavam = !!def?.colunas.some((c) => c.tipo === "catalogo" && c.key === COLUNA_RENAVAM);
  const chavesChassis = useMemo(
    () => (temRenavam && isHydrated ? [...new Set(veiculos.map((v) => v.chassi))].sort().join("|") : ""),
    [temRenavam, isHydrated, veiculos],
  );
  const [renavams, setRenavams] = useState<ReadonlyMap<string, RenavamInfo>>(() => new Map());
  useEffect(() => {
    if (!chavesChassis) return;
    let vivo = true;
    void buscarRenavams(chavesChassis.split("|"), consultarRenavamSupabase).then((m) => {
      if (vivo) setRenavams(m);
    });
    return () => {
      vivo = false;
    };
  }, [chavesChassis]);

  const apoio: ApoioLinhas = useMemo(
    () => ({
      nomeLoja,
      fipe: mapaFipeAntiga(fipeBatch),
      fipeConfirmada: mapaFipeConfirmada(fipeBatch),
      aaPorPlaca: d.aa.porPlaca,
      renavam: temRenavam ? renavams : undefined,
    }),
    [nomeLoja, fipeBatch, d.aa.porPlaca, temRenavam, renavams],
  );

  const estadosFipe = useMemo(() => mapaEstadoFipe(fipeBatch), [fipeBatch]);

  const placaGuardada = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of d.eventosValor) if (e.placa && !m.has(e.chassi)) m.set(e.chassi, e.placa);
    for (const e of d.eventosCarro) if (e.placa && !m.has(e.chassi)) m.set(e.chassi, e.placa);
    return m;
  }, [d.eventosValor, d.eventosCarro]);

  const res = useMemo(() => {
    if (!def) return { membros: [], sairam: [] };
    return calcularMembros({
      veiculos,
      modo: def.modo,
      filtro,
      apoio: { anoRef: new Date().getFullYear() },
      manuais: d.manuais,
      chassisComValor: r.chassisComValor,
      placaGuardada: (c) => placaGuardada.get(c) ?? null,
    });
  }, [def, veiculos, filtro, d.manuais, r.chassisComValor, placaGuardada]);

  // Último valor por carro (autoria da linha) e por célula (tooltip "antes").
  const { ultimaPorCarro, ultimoValorEm } = useMemo(() => {
    const ult = new Map<string, { em: string; por: string | null }>();
    const valEm = new Map<string, string>();
    for (const [k, e] of d.celulas) {
      if (!e.servidor) continue;
      const ch = k.slice(0, k.indexOf("|"));
      const a = ult.get(ch);
      if (!a || e.servidor.em > a.em) ult.set(ch, { em: e.servidor.em, por: e.servidor.por });
      if (e.servidor.valor != null && (valEm.get(ch) ?? "") < e.servidor.em) valEm.set(ch, e.servidor.em);
    }
    for (const m of d.manuais.values()) {
      const a = ult.get(m.chassi);
      if (!a || m.atualizado_em > a.em) ult.set(m.chassi, { em: m.atualizado_em, por: m.atualizado_por });
    }
    return { ultimaPorCarro: ult, ultimoValorEm: valEm };
  }, [d.celulas, d.manuais]);

  const ultimoEventoCelula = useMemo(() => {
    const m = new Map<string, (typeof d.eventosValor)[number]>();
    for (const e of d.eventosValor) {
      const k = chaveCelula(e.chassi, e.coluna_id);
      if (!m.has(k)) m.set(k, e);
    }
    return m;
  }, [d]);

  const selos = useMemo(
    () =>
      d.corte
        ? selosEntrada({ membros: res.membros, corte: d.corte, eventos: d.eventosEstoque, manuais: d.manuais, ultimoValorEm, diffLigado: d.diffLigado })
        : new Map(),
    [d.corte, res.membros, d.eventosEstoque, d.manuais, ultimoValorEm, d.diffLigado],
  );

  const colunas = useMemo(() => (def ? colunasVisiveis(def) : []), [def]);
  const preenchiveis = useMemo(() => (def ? colunasPreenchiveis(def) : []), [def]);
  // Selo/ação de FIPE aparecem UMA vez por linha: na "FIPE (confirmada)" se visível, senão na "FIPE".
  const colunaAcaoFipe = colunas.some((c) => c.tipo === "catalogo" && c.key === "fipe_confirmada") ? "fipe_confirmada" : "fipe";
  const moedas = useMemo(() => preenchiveis.filter((c) => c.formato === "moeda"), [preenchiveis]);

  const mudouCelula = useCallback(
    (chassi: string, colunaId: string) => {
      const e = d.celulas.get(chaveCelula(chassi, colunaId));
      return !!(d.corte && e?.servidor && e.servidor.em > d.corte && e.servidor.por !== d.meuId);
    },
    [d.celulas, d.corte, d.meuId],
  );

  const linhas = useMemo(() => {
    return res.membros.map((m) => {
      const linha = montarLinha(m.veiculo, apoio);
      const ch = m.veiculo.chassi;
      const avisos = def ? avisosDaLinha(def, linha, (col) => valorDe(ch, col)) : new Map<string, string[]>();
      return {
        m,
        linha,
        avisos,
        semPreencher: moedas.some((c) => valorDe(ch, c.id) == null),
        mudou: selos.has(ch) || preenchiveis.some((c) => mudouCelula(ch, c.id)),
        custoNbs: calcularCustoAA(linha).fonte === "NBS",
      };
    });
  }, [res.membros, apoio, def, valorDe, moedas, preenchiveis, selos, mudouCelula]);

  // ─── Ordenação ────────────────────────────────────────────────────────────
  // Edição NÃO faz a linha pular: a ordem é "congelada" (ranking) no clique do cabeçalho e só
  // é refeita quando a pessoa ordena de novo, clica em "Reordenar" ou entram/saem carros —
  // como no Excel, que não reordena sozinho ao digitar. Enquanto isso, Enter desce para a
  // linha de baixo da tela, que continua a mesma.
  // Só colunas VISÍVEIS ordenam: ordenação salva de coluna oculta/arquivada (ou "Última
  // alteração" escondida) é ignorada aqui e apagada do navegador no effect abaixo.
  const colunaOrdem = useMemo(() => {
    if (!ordenacao || !def) return null;
    const { coluna } = ordenacao;
    if (coluna === "ultima") {
      if (def.mostrarUltimaAlteracao === false) return null;
      return { tipo: "data" as TipoOrdem, valor: (l: (typeof linhas)[number]) => ultimaPorCarro.get(l.m.veiculo.chassi)?.em ?? null };
    }
    if (coluna.startsWith("pre:")) {
      const c = colunas.find((x) => x.tipo === "preenchivel" && x.id === coluna.slice(4));
      if (!c || c.tipo !== "preenchivel") return null;
      return { tipo: tipoPorFormato(c.formato), valor: (l: (typeof linhas)[number]) => valorDe(l.m.veiculo.chassi, c.id) as ValorOrdem };
    }
    const c = colunas.find((x) => x.tipo === "catalogo" && x.key === coluna.slice(4));
    const col = c && c.tipo === "catalogo" ? getColuna(c.key) : undefined;
    if (!col) return null;
    return { tipo: tipoPorFormato(col.formato), valor: (l: (typeof linhas)[number]) => col.getValor(l.linha) as ValorOrdem };
  }, [ordenacao, def, colunas, ultimaPorCarro, valorDe]);
  // Ordenação efetiva (a salva, se a coluna ainda está na tela).
  const ordemAtiva: Ordenacao = colunaOrdem ? ordenacao : null;
  const ordemInvalida = !!(def && ordenacao && !colunaOrdem);
  useEffect(() => {
    if (ordemInvalida) window.localStorage.removeItem(chaveOrdenacao(id));
  }, [ordemInvalida, id]);

  const ordemViva = useMemo(
    () => (ordenacao && colunaOrdem ? ordenarPor(linhas, colunaOrdem.valor, colunaOrdem.tipo, ordenacao.dir).map((l) => l.m.veiculo.chassi) : null),
    [linhas, ordenacao, colunaOrdem],
  );
  // Conjunto de carros (ordenado): só entrada/saída de carro refaz a ordem, não a ordem de chegada.
  const chaveMembros = useMemo(() => linhas.map((l) => l.m.veiculo.chassi).sort().join(","), [linhas]);
  const chaveCongelar = `${ordenacao ? `${ordenacao.coluna}:${ordenacao.dir}` : "-"}|${gatilhoOrdem}|${chaveMembros}|${colunaOrdem ? 1 : 0}`;
  const [congelado, setCongelado] = useState<{ chave: string; ranking: Map<string, number> } | null>(null);
  if (ordemViva && congelado?.chave !== chaveCongelar) {
    // Ajuste de estado durante o render (padrão do React para estado derivado com memória).
    setCongelado({ chave: chaveCongelar, ranking: new Map(ordemViva.map((c, i) => [c, i])) });
  }
  const ranking = ordemViva && congelado?.chave === chaveCongelar ? congelado.ranking : null;
  const ordenadas = useMemo(() => aplicarRanking(linhas, (l) => l.m.veiculo.chassi, ranking), [linhas, ranking]);
  const ordemDesatualizada = !!(ordemViva && ranking && ordemViva.some((c, i) => ranking.get(c) !== i));

  function ordenarPorColuna(coluna: string) {
    const nova = proximaOrdenacao(ordemAtiva, coluna);
    setOrdenacao(nova);
    setGatilhoOrdem((g) => g + 1);
    const raw = gravarOrdenacao(nova);
    if (raw) window.localStorage.setItem(chaveOrdenacao(id), raw);
    else window.localStorage.removeItem(chaveOrdenacao(id));
  }

  const termo = busca.trim().toLowerCase();
  const placaBusca = normalizarPlaca(busca);
  const naTela = ordenadas.filter((l) => {
    if (termo) {
      const v = l.m.veiculo;
      const ok = (placaBusca !== "" && placaCasa(v.placa, placaBusca)) || (v.modelo ?? "").toLowerCase().includes(termo) || v.chassi.toLowerCase().includes(termo);
      if (!ok) return false;
    }
    if (chips.has("sem_preencher") && !l.semPreencher) return false;
    if (chips.has("mudou") && !l.mudou) return false;
    if (chips.has("custo_nbs") && !l.custoNbs) return false;
    if (chips.has("manuais") && l.m.origem !== "manual") return false;
    if (chips.has("com_aviso") && l.avisos.size === 0) return false;
    return true;
  });
  const contagem: Record<Chip, number> = {
    sem_preencher: linhas.filter((l) => l.semPreencher).length,
    mudou: linhas.filter((l) => l.mudou).length,
    custo_nbs: linhas.filter((l) => l.custoNbs).length,
    manuais: linhas.filter((l) => l.m.origem === "manual").length,
    com_aviso: linhas.filter((l) => l.avisos.size > 0).length,
  };
  const pendentes = [...d.celulas.values()].filter((e) => e.status !== "ocioso").length;

  // ─── Ações ─────────────────────────────────────────────────────────────────

  async function acaoCarro(chassi: string, acao: "incluir" | "ocultar" | null, placa: string | null, msg: string) {
    try {
      await r.alterarCarro(chassi, acao, placa);
      showSuccessToast(msg);
    } catch (e) {
      showErrorToast(e instanceof Error ? e.message : String(e));
    }
  }

  async function salvarDef(nova: DefinicaoRelatorio, extra: { nome?: string; privado?: boolean } = {}): Promise<boolean> {
    try {
      const st = await r.editarRelatorio({ definicao: nova, ...extra });
      if (st === "conflito") {
        showErrorToast("Outra pessoa alterou o relatório agora há pouco. Recarreguei a versão dela; refaça a sua mudança.");
        return false;
      }
      return true;
    } catch (e) {
      showErrorToast(e instanceof Error ? e.message : String(e));
      return false;
    }
  }

  function exportar(soTela: boolean, comValores = true) {
    if (!def || !d.rel) return null;
    const relDef = construirDefSalvo(d.rel.nome, def, filtro ? filtroSalvoComoExtras(filtro, nomeLoja) : []);
    // Exporta na ordem da tela (ordenação atual), com ou sem o filtro/busca da tela.
    const rows = (soTela ? naTela : ordenadas).map((l) => l.linha);
    const montado = montarSalvo(relDef, rows, (ch, col) => r.valorDe(ch, col), { valoresPreenchiveis: comValores });
    return { relDef, montado, total: rows.length };
  }

  async function baixar(tipo: "xlsx" | "pdf") {
    const x = exportar(false);
    if (!x || !d.rel) return;
    try {
      const arq = tipo === "xlsx" ? await baixarXlsxSalvo(d.rel.nome, x.relDef, x.montado, x.total) : await baixarPdfSalvo(d.rel.nome, x.relDef, x.montado, x.total);
      showSuccessToast(`${arq} gerado (${x.total} carros; "Saíram" fica fora).`);
    } catch (e) {
      showErrorToast(e instanceof Error ? e.message : String(e));
    }
  }

  async function imprimir(o: OpcoesImpressao) {
    const x = exportar(o.soDaTela, o.comValores);
    if (!x || !d.rel) return;
    const ok = await imprimirSalvo(d.rel.nome, x.relDef, x.montado, x.total, { linhasEmBranco: o.linhasEmBranco });
    if (!ok) showErrorToast("O navegador bloqueou a janela de impressão. Libere pop-ups para este site.");
    else setDialogo(null);
  }

  async function duplicar() {
    if (!def || !d.rel) return;
    try {
      // Nomes visíveis para evitar colisão; privado de outro admin colide no banco e tenta o próximo.
      const nomesUsados = (await listarRelatorios()).map((x) => x.nome);
      const nr = await duplicarRelatorio({
        nome: d.rel.nome,
        definicao: def,
        privado: d.rel.privado,
        manuais: d.manuais.values(),
        chassisNoEstoque: new Set(veiculos.map((v) => v.chassi)),
        nomesUsados,
      });
      showSuccessToast(
        `"${nr.nome}" criado (sem os valores preenchidos)${nr.puladas ? `; ${nr.puladas} marcação(ões) de carro fora do estoque ficaram de fora` : ""}.`,
      );
      router.push(`/relatorios/${nr.id}`);
    } catch (e) {
      showErrorToast(e instanceof Error ? e.message : String(e));
    }
  }

  async function excluir() {
    try {
      await excluirRelatorio(id);
      showSuccessToast("Relatório na lixeira (30 dias). Dá para restaurar em Relatórios.");
      router.push("/relatorios");
    } catch (e) {
      showErrorToast(e instanceof Error ? e.message : String(e));
    }
  }

  // ─── Estados ───────────────────────────────────────────────────────────────

  if (d.status === "carregando" && !d.rel) return <SkeletonCard tall />;
  if (d.status === "nao_encontrado") {
    return (
      <div className="rounded-lg border border-[var(--border-soft)] p-6 text-sm">
        Relatório não encontrado (pode ter sido excluído ou ser privado de outro admin).{" "}
        <Link href="/relatorios" className="underline">
          Voltar para Relatórios
        </Link>
      </div>
    );
  }
  if (d.status === "erro" && !d.rel) {
    return (
      <div className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
        {d.erro}
        <button type="button" className={`${BTN} ml-3`} onClick={() => void r.carregar()}>
          Tentar de novo
        </button>
      </div>
    );
  }
  if (!d.rel || !d.leitura) return <SkeletonCard tall />;
  if (!d.leitura.ok || !def) {
    return <div className="rounded-lg border border-red-300 p-4 text-sm text-red-700">Definição do relatório com erro: {d.leitura.ok ? "" : d.leitura.erro}</div>;
  }

  const rel = d.rel;
  const mostrarUltima = def.mostrarUltimaAlteracao !== false;
  const descFiltro = filtro ? descreverFiltroSalvo(filtro, nomeLoja) : "Filtro com erro";
  const nbsHora = d.nbs?.concluido_em ?? d.nbs?.iniciado_em ?? null;
  const aaVelho = d.aaVelho;

  return (
    <div className="space-y-4">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-xs text-[var(--text-muted)]">
            <Link href="/relatorios" className="hover:underline">
              Relatórios
            </Link>{" "}
            › {rel.nome}
          </div>
          <h1 className="text-xl font-bold text-[var(--text-strong)]">{rel.nome}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
            <span title={`Filtro salvo. Para mudar: menu ⋯ › Alterar filtro.`}>
              {descFiltro} · {def.modo === "fixo" ? "lista fixa" : "automático"}
            </span>
            {contagem.manuais > 0 && <Selo tom="roxo">+ {contagem.manuais} manuais</Selo>}
            {rel.privado && <Selo>privado</Selo>}
            <Selo tom={nbsHora ? "verde" : "neutro"} titulo="Custos, entradas e saídas vêm do NBS. O que vocês digitam aparece para o outro na hora.">
              {nbsHora ? `NBS de ${quandoCurto(nbsHora)}` : "NBS: diff ainda não ligado"}
            </Selo>
            <Selo tom={!d.aaCarregado || !d.aa.disponivel ? "neutro" : aaVelho ? "ambar" : "azul"} titulo="Último XLS de avaliações do Auto Avaliar. Importar: menu ⋯.">
              {!d.aaCarregado ? "Auto Avaliar: carregando…" : !d.aa.disponivel ? "Auto Avaliar indisponível: custo pelo NBS" : d.aaImport ? `Auto Avaliar de ${quandoCurto(d.aaImport.criado_em)}` : "Auto Avaliar: nenhum import"}
            </Selo>
            <span title={d.realtime ? "Atualiza ao vivo" : "Sem conexão ao vivo: atualiza a cada 30 s"} className={cn("inline-block h-2 w-2 rounded-full", d.realtime ? "bg-emerald-500" : "bg-zinc-400")} />
          </div>
          {filtroLeitura && !filtroLeitura.ok && (
            <p className="mt-1 text-sm text-red-600">Filtro com erro: {filtroLeitura.erro}. Nenhum carro entra pelo filtro até corrigir (menu ⋯ › Alterar filtro).</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={BTN} onClick={() => setDialogo("adicionar")}>
            <Plus className="h-4 w-4" /> Adicionar carro
          </button>
          <button type="button" className={BTN} onClick={() => setDialogo("colunas")}>
            <Columns3 className="h-4 w-4" /> Editar colunas
          </button>
          <button type="button" className={BTN} onClick={() => setHistorico(true)}>
            <History className="h-4 w-4" /> Histórico
          </button>
          <button type="button" className={BTN} onClick={() => setDialogo("imprimir")}>
            <Printer className="h-4 w-4" /> Imprimir
          </button>
          <button type="button" className={BTN_PRIM} onClick={() => void baixar("xlsx")}>
            <Download className="h-4 w-4" /> Exportar Excel
          </button>
          <div className="relative">
            <button type="button" className={BTN} aria-label="Mais ações" aria-expanded={menu} onClick={() => setMenu((x) => !x)}>
              <MoreHorizontal className="h-4 w-4" />
            </button>
            {menu && (
              <div className="absolute right-0 z-30 mt-1 w-60 rounded-md border border-[var(--border-soft)] bg-[var(--bg-surface)] py-1 text-sm shadow-lg" onMouseLeave={() => setMenu(false)}>
                {[
                  { l: "Exportar PDF", f: () => void baixar("pdf"), icon: <FileText className="h-4 w-4" /> },
                  { l: "Importar avaliações do Auto Avaliar (XLS)", f: () => setDialogo("aa") },
                  { l: "Alterar filtro / nome…", f: () => setDialogo("config") },
                  { l: "Duplicar relatório", f: () => void duplicar() },
                  { l: "Excluir relatório…", f: () => setDialogo("excluir") },
                ].map((it) => (
                  <button
                    key={it.l}
                    type="button"
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-muted)]"
                    onClick={() => {
                      setMenu(false);
                      it.f();
                    }}
                  >
                    {it.icon}
                    {it.l}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Busca + chips */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            className="w-full rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] py-1.5 pl-8 pr-2 text-sm"
            placeholder="Buscar por placa ou modelo"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            aria-label="Buscar por placa ou modelo"
          />
        </div>
        {CHIPS.map((c) => (
          <button
            key={c.k}
            type="button"
            aria-pressed={chips.has(c.k)}
            onClick={() =>
              setChips((s) => {
                const n = new Set(s);
                if (n.has(c.k)) n.delete(c.k);
                else n.add(c.k);
                return n;
              })
            }
            className={cn(
              "rounded-full border px-2.5 py-1 text-xs",
              chips.has(c.k) ? "border-[var(--brand-700)] bg-[var(--brand-700)] text-white" : "border-[var(--border-base)] text-[var(--text-body)] hover:bg-[var(--bg-muted)]",
            )}
          >
            {c.l} {contagem[c.k]}
          </button>
        ))}
        <span className="ml-auto text-xs text-[var(--text-muted)]">
          {naTela.length === linhas.length ? `${linhas.length} carros` : `${naTela.length} de ${linhas.length} carros`} ·{" "}
          {pendentes > 0 ? `${pendentes} salvando/pendentes` : "Tudo salvo"} · Enter salva e desce · Esc desfaz
          {ordemDesatualizada && (
            <>
              {" · "}
              <button type="button" className="font-medium text-[var(--brand-700)] underline" onClick={() => setGatilhoOrdem((g) => g + 1)} title="Valores mudaram desde a ordenação; as linhas não pulam enquanto você digita">
                Reordenar
              </button>
            </>
          )}
        </span>
      </div>

      {!isHydrated ? (
        <SkeletonCard tall />
      ) : (
        <div className="max-h-[70vh] overflow-auto rounded-lg border border-[var(--border-soft)]">
          <table className="w-full border-separate border-spacing-0 text-sm">
            <thead className="sticky top-0 z-20 bg-[var(--bg-muted)] text-left text-xs text-[var(--text-muted)]">
              <tr>
                {colunas.map((c) => {
                  const tk = c.tipo === "catalogo" ? `col:${c.key}` : `pre:${c.id}`;
                  return (
                    <th
                      key={tk}
                      aria-sort={ariaSort(ordemAtiva, tk)}
                      className={cn(
                        "whitespace-nowrap border-b border-[var(--border-soft)] p-0 font-semibold",
                        c.tipo === "preenchivel" && "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200",
                        c.tipo === "catalogo" && c.key === "placa" && "sticky left-0 z-10 bg-[var(--bg-muted)]",
                      )}
                      title={c.tipo === "preenchivel" ? `Preenchível (${c.formato}) · salva ao sair da célula` : undefined}
                    >
                      <BotaoOrdenar rotulo={rotuloColuna(c)} ordenacao={ordemAtiva} coluna={tk} direita={numerico(c)} onClick={() => ordenarPorColuna(tk)} />
                    </th>
                  );
                })}
                {mostrarUltima && (
                  <th aria-sort={ariaSort(ordemAtiva, "ultima")} className="whitespace-nowrap border-b border-[var(--border-soft)] p-0">
                    <BotaoOrdenar rotulo="Última alteração" ordenacao={ordemAtiva} coluna="ultima" onClick={() => ordenarPorColuna("ultima")} />
                  </th>
                )}
                <th className="border-b border-[var(--border-soft)] px-2 py-2" aria-label="Ações" />
              </tr>
            </thead>
            <tbody>
              {naTela.map((l, i) => {
                const v = l.m.veiculo;
                const ult = ultimaPorCarro.get(v.chassi);
                const selo = selos.get(v.chassi);
                return (
                  <tr key={v.chassi} className={cn("hover:bg-[var(--bg-muted)]/40", l.mudou && "bg-blue-50/40 dark:bg-blue-950/20")}>
                    {colunas.map((c) => {
                      if (c.tipo === "catalogo") {
                        if (c.key === "placa") {
                          return (
                            <td key={c.key} className="sticky left-0 z-10 whitespace-nowrap border-b border-[var(--border-soft)] bg-[var(--bg-surface)] px-2 py-1">
                              <div className="flex items-center gap-1.5">
                                {ult && <Avatar iniciais={iniciaisAutor(ult.por, ctx)} titulo={`Última alteração: ${nomeAutor(ult.por, ctx)} · ${quandoCurto(ult.em)}`} />}
                                <span className="font-semibold">{v.placa || "—"}</span>
                                {selo === "novo" && <Selo tom="azul">novo</Selo>}
                                {selo === "voltou" && <Selo tom="verde">voltou</Selo>}
                                {l.m.origem === "manual" && <Selo tom="roxo" titulo={`Adicionado à mão por ${nomeAutor(d.manuais.get(v.chassi)?.atualizado_por, ctx)}`}>manual</Selo>}
                                {l.custoNbs && <Selo tom="ambar" titulo="Sem avaliação do Auto Avaliar confiável com valor: custo e valoriza vêm do NBS">custo NBS</Selo>}
                              </div>
                            </td>
                          );
                        }
                        if (c.key === colunaAcaoFipe) {
                          const valorFipe = c.key === "fipe_confirmada" ? (l.linha.fipe_confirmada ?? null) : (l.linha.fipe ?? null);
                          return (
                            <td key={c.key} className="whitespace-nowrap border-b border-[var(--border-soft)] px-1 py-0.5 text-right tabular-nums">
                              <CelulaFipe
                                chassi={v.chassi}
                                placa={v.placa}
                                valor={valorFipe}
                                texto={textoCatalogo(c, l.linha)}
                                estado={estadoFipe(estadosFipe, v.chassi)}
                                batchCarregado={fipeBatch !== null}
                                linha={i}
                                colunaId={`fipe:${c.key}`}
                                autor={autorFipe}
                                onDefinirFipe={() => setFipeVeiculo(v)}
                              />
                            </td>
                          );
                        }
                        return (
                          <td key={c.key} className={cn("whitespace-nowrap border-b border-[var(--border-soft)] px-2 py-1", numerico(c) && "text-right tabular-nums")}>
                            {textoCatalogo(c, l.linha)}
                            {c.key === COLUNA_RENAVAM && l.linha.renavam && l.linha.renavam_valido === false && (
                              <span className="ml-1 cursor-help text-amber-600 dark:text-amber-400" title={TEXTO_RENAVAM_INVALIDO} aria-label={TEXTO_RENAVAM_INVALIDO} role="img">
                                ⚠
                              </span>
                            )}
                          </td>
                        );
                      }
                      const k = chaveCelula(v.chassi, c.id);
                      const est = d.celulas.get(k) ?? CELULA_VAZIA;
                      const ev = ultimoEventoCelula.get(k);
                      const titulo = est.servidor
                        ? `${c.label}: alterado por ${nomeAutor(est.servidor.por, ctx)} às ${quandoCurto(est.servidor.em)}${ev ? ` · antes ${formatarValor(ev.antes_texto ?? ev.antes_num, c.formato as FormatoPreenchivel) || "vazio"}` : ""}`
                        : `${c.label} · ${v.placa}`;
                      return (
                        <td key={c.id} className="border-b border-[var(--border-soft)] px-1 py-0.5">
                          <CelulaEditavel
                            estado={est}
                            formato={c.formato}
                            avisos={l.avisos.get(c.id) ?? []}
                            mudou={mudouCelula(v.chassi, c.id)}
                            titulo={titulo}
                            nomeDela={nomeAutor(est.dela?.por, ctx)}
                            linha={i}
                            colunaId={c.id}
                            onSalvar={(valor) => void r.salvarCelula({ chassi: v.chassi, placa: v.placa, colunaId: c.id, texto: c.formato === "texto", valor })}
                            onManterOMeu={() => {
                              const m = manterOMeu(est);
                              if (m) void r.salvarCelula({ chassi: v.chassi, placa: v.placa, colunaId: c.id, texto: c.formato === "texto", valor: m.valor, versao: m.versaoEsperada });
                            }}
                            onUsarODela={() => r.definirCelula(v.chassi, c.id, usarODela(est))}
                          />
                        </td>
                      );
                    })}
                    {mostrarUltima && (
                      <td className="whitespace-nowrap border-b border-[var(--border-soft)] px-2 py-1 text-xs text-[var(--text-muted)]">
                        {ult ? `${nomeAutor(ult.por, ctx)} · ${quandoCurto(ult.em)}` : ""}
                      </td>
                    )}
                    <td className="border-b border-[var(--border-soft)] px-1 py-1">
                      <button
                        type="button"
                        className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-muted)]"
                        title="Ocultar deste relatório (vai para Saíram; os valores ficam guardados)"
                        aria-label={`Ocultar ${v.placa}`}
                        onClick={() =>
                          void acaoCarro(v.chassi, "ocultar", v.placa, `${v.placa} foi para "Saíram".`)
                        }
                      >
                        <EyeOff className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
              {naTela.length === 0 && (
                <tr>
                  <td colSpan={colunas.length + 2} className="px-3 py-8 text-center text-sm text-[var(--text-muted)]">
                    {linhas.length === 0
                      ? def.modo === "fixo"
                        ? "Lista fixa vazia: use Adicionar carro."
                        : `"${descFiltro}" não tem carros hoje. Quando entrar algum, ele aparece aqui sozinho.`
                      : 'Nenhum carro com esses filtros. O carro pode ter saído (veja "Saíram").'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Saíram */}
      {res.sairam.length > 0 && (
        <section className="rounded-lg border border-[var(--border-soft)]">
          <button type="button" className="flex w-full items-center justify-between px-3 py-2 text-left" onClick={() => setMostrarSairam((x) => !x)} aria-expanded={mostrarSairam}>
            <span className="font-semibold text-[var(--text-strong)]">Saíram ({res.sairam.length})</span>
            <span className="text-xs text-[var(--text-muted)]">os valores preenchidos ficam guardados se o carro voltar · fora do Excel</span>
          </button>
          {mostrarSairam && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-[var(--bg-muted)] text-left text-xs text-[var(--text-muted)]">
                  <tr>
                    <th className="px-2 py-1.5">Placa</th>
                    <th className="px-2 py-1.5">Modelo</th>
                    <th className="px-2 py-1.5">Motivo</th>
                    {preenchiveis.map((c) => (
                      <th key={c.id} className="px-2 py-1.5 text-right">
                        Último {c.label}
                      </th>
                    ))}
                    <th className="px-2 py-1.5" />
                  </tr>
                </thead>
                <tbody>
                  {res.sairam.map((s) => (
                    <tr key={s.chassi} className="border-t border-[var(--border-soft)]">
                      <td className="px-2 py-1 font-semibold">
                        {s.placa ?? s.chassi} {s.manual && <Selo tom="roxo">manual</Selo>}
                      </td>
                      <td className="px-2 py-1">{s.veiculo?.modelo ?? "—"}</td>
                      <td className="px-2 py-1 text-xs">
                        {MOTIVO[s.motivo]}
                        {s.manual && ` por ${nomeAutor(s.manual.atualizado_por, ctx)} · ${quandoCurto(s.manual.atualizado_em)}`}
                      </td>
                      {preenchiveis.map((c) => (
                        <td key={c.id} className="px-2 py-1 text-right tabular-nums">
                          {formatarValor(r.valorDe(s.chassi, c.id), c.formato) || "—"}
                        </td>
                      ))}
                      <td className="px-2 py-1 text-right">
                        {s.veiculo && (
                          <button
                            type="button"
                            className={BTN}
                            onClick={() => {
                              const pelofiltro =
                                def.modo === "automatico" && filtro && s.veiculo
                                  ? filtrarEstoque([s.veiculo], filtroSalvoParaFiltrosEstoque(filtro), { anoRef: new Date().getFullYear() }).length > 0
                                  : false;
                              void acaoCarro(s.chassi, pelofiltro ? null : "incluir", s.placa, `${s.placa ?? s.chassi} voltou para o relatório.`);
                            }}
                          >
                            <RotateCcw className="h-3.5 w-3.5" /> Trazer de volta
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Diálogos */}
      {dialogo === "adicionar" && (
        <AdicionarCarroDialog
          veiculos={veiculos}
          nomeLoja={nomeLoja}
          estado={(ch) => {
            const m = res.membros.find((x) => x.veiculo.chassi === ch);
            return m ? m.origem : null;
          }}
          onAdicionar={async (v) => {
            const oculto = d.manuais.get(v.chassi)?.acao === "ocultar";
            const pelofiltro =
              def.modo === "automatico" && filtro ? filtrarEstoque([v], filtroSalvoParaFiltrosEstoque(filtro), { anoRef: new Date().getFullYear() }).length > 0 : false;
            await acaoCarro(v.chassi, oculto && pelofiltro ? null : "incluir", v.placa, `${v.placa} adicionado.`);
          }}
          onFechar={() => setDialogo(null)}
        />
      )}
      {dialogo === "colunas" && (
        <EditarColunasDialog
          nome={rel.nome}
          def={def}
          temValor={(colId) => [...d.celulas.entries()].some(([k, e]) => k.endsWith(`|${colId}`) && e.servidor?.valor != null)}
          onFechar={() => setDialogo(null)}
          onSalvar={async (nova) => {
            if (await salvarDef(nova)) {
              showSuccessToast("Colunas salvas.");
              setDialogo(null);
            }
          }}
        />
      )}
      {dialogo === "config" && (
        <ConfigurarRelatorioDialog
          nome={rel.nome}
          filtro={filtro ?? { versao: 1 }}
          modo={def.modo}
          privado={rel.privado}
          opcoes={opcoesDoEstoque(veiculos, nomeLoja)}
          veiculos={veiculos}
          onFechar={() => setDialogo(null)}
          onSalvar={async (p) => {
            // Automático → lista fixa: os carros de hoje viram "incluídos à mão" (antes de gravar a definição).
            if (def.modo === "automatico" && p.modo === "fixo") {
              const doFiltro = res.membros.filter((m) => m.origem === "filtro");
              const falhas = await emLotes(doFiltro, 8, (m) => definirCarro(id, m.veiculo.chassi, "incluir", m.veiculo.placa));
              if (falhas > 0) {
                showErrorToast(`${falhas} carro(s) não entraram na lista fixa. Nada foi alterado no modo; tente de novo.`);
                return;
              }
            }
            const ok = await salvarDef({ ...def, filtros: p.filtro, modo: p.modo }, { nome: p.nome, privado: p.privado });
            if (ok) {
              showSuccessToast("Relatório atualizado.");
              setDialogo(null);
            }
          }}
        />
      )}
      {dialogo === "aa" && (
        <ImportarAADialog
          placasRelatorio={linhas.map((l) => l.m.veiculo.placa)}
          vigente={d.aa.porPlaca}
          onImportado={r.recarregarAA}
          onFechar={() => setDialogo(null)}
        />
      )}
      {dialogo === "imprimir" && (
        <ImprimirDialog totalTela={naTela.length} totalTodos={linhas.length} onImprimir={imprimir} onFechar={() => setDialogo(null)} />
      )}
      {dialogo === "excluir" && (
        <Dialogo
          titulo={`Excluir "${rel.nome}"?`}
          onFechar={() => setDialogo(null)}
          rodape={
            <>
              <button type="button" className={BTN} onClick={() => setDialogo(null)}>
                Cancelar
              </button>
              <button type="button" className={BTN_PERIGO} onClick={() => void excluir()}>
                Excluir
              </button>
            </>
          }
        >
          <p className="text-sm">
            {linhas.length} carros. O relatório vai para a lixeira por 30 dias e pode ser restaurado. Os carros e custos não são afetados.
          </p>
        </Dialogo>
      )}
      {fipeVeiculo && <FipeReviewDrawer veiculo={fipeVeiculo} open aplicarTodosPadrao={false} onClose={() => setFipeVeiculo(null)} />}
      {historico && (
        <PainelHistorico
          eventosValor={d.eventosValor}
          eventosCarro={d.eventosCarro}
          eventosEstoque={d.eventosEstoque}
          chassisDoRelatorio={new Set([...res.membros.map((m) => m.veiculo.chassi), ...res.sairam.map((s) => s.chassi)])}
          ctx={ctx}
          onFechar={() => setHistorico(false)}
        />
      )}
    </div>
  );
}

function BotaoOrdenar({
  rotulo,
  ordenacao,
  coluna,
  direita,
  onClick,
}: {
  rotulo: string;
  ordenacao: Ordenacao;
  coluna: string;
  direita?: boolean;
  onClick: () => void;
}) {
  const ativa = ordenacao?.coluna === coluna ? ordenacao.dir : null;
  const Icone = ativa === "asc" ? ArrowUp : ativa === "desc" ? ArrowDown : ArrowUpDown;
  return (
    <button
      type="button"
      onClick={onClick}
      title={ativa === "asc" ? "Crescente · clique para decrescente" : ativa === "desc" ? "Decrescente · clique para voltar à ordem padrão" : "Ordenar crescente"}
      className={cn("flex w-full items-center gap-1 px-2 py-2 hover:bg-black/5 dark:hover:bg-white/5", direita && "justify-end")}
    >
      {rotulo}
      <Icone className={cn("h-3 w-3 shrink-0", ativa ? "opacity-100" : "opacity-30")} aria-hidden="true" />
    </button>
  );
}
