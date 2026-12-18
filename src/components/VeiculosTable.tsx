"use client";

import { useMemo, useState } from "react";
import {
  useReactTable,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  getPaginationRowModel,
  flexRender,
  type ColumnDef,
} from "@tanstack/react-table";
import { ArrowUpDown, ArrowUp, ArrowDown, AlertTriangle, X, ClipboardCheck, BarChart3, Repeat, BadgeAlert, FileSpreadsheet } from "lucide-react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { classificarPatio } from "@/lib/inventory/status";
import { normalizarIdentificador } from "@/lib/utils/placa";
import { estaReservado } from "@/lib/inventory/reservado";
import { filtrosDaTela, rotuloPeriodoEntrada } from "@/lib/inventory/filtros-estoque";
import { descreverFiltros } from "@/lib/mesa/filtros";
import { cn, formatBRL, formatInt } from "@/lib/utils";
import { calcularCustoReal } from "@/lib/export/custo-real";
import { mapaFipeConfirmada, montarLinha } from "@/lib/relatorios/linhas";
import { carregarAAVigente } from "@/lib/relatorios/queries";
import { criarUltimaRequisicao } from "@/lib/relatorios/requisicao";
import type { AvaliacaoAA } from "@/lib/aa/custo-aa";
import { ResumoPorDimensao } from "./ResumoPorDimensao";
import { FipeBatchRunner } from "./FipeBatchRunner";
import type { VeiculoParsed } from "@/lib/parsers/nbs-xlsx";
import { ExportDropdown } from "./ui/ExportDropdown";
import { useExcelConsolidado } from "./veiculos/useExcelConsolidado";
import { useVeiculosTable, type FiltrosPrioridade, type StatusFiltro } from "./veiculos/useVeiculosTable";
import { FiltrosVeiculos } from "./veiculos/FiltrosVeiculos";
import { VeiculoCardMobile } from "./veiculos/VeiculoCardMobile";
import { BulkMarcarRepasseModal } from "./repasses/BulkMarcarRepasseModal";
import { ConfigurarRelatorioEstoqueModal } from "./veiculos/ConfigurarRelatorioEstoqueModal";
import { GerarRodadaModal } from "./mesa/GerarRodadaModal";
import { filtroSalvoDaTela } from "@/lib/relatorios/filtro-salvo";
import { particionarParaBulkSubir } from "@/lib/repasses/bulk";
import { showInfoToast, showSuccessToast } from "./ui/Toast";
import { SegmentedToggle } from "@/components/ui/SegmentedToggle";
import { EstoqueKpis, EstoqueKpisAnterior } from "@/components/veiculos/EstoqueKpis";
import { useLayoutEstoque } from "@/components/veiculos/useLayoutEstoque";
import { FaixaConsignados } from "@/components/veiculos/FaixaConsignados";
import { AvisoVendido } from "@/components/veiculos/AvisoVendido";
import { avaliarAvisoVendido } from "@/lib/veiculos/aviso-vendido";
import { SeloConsignado } from "@/components/ui/SeloConsignado";
import { usePodeEditar } from "@/lib/auth/papel-contexto";

const ID_TABELA = "estoque-tabela";

function ehPreparacao(v: VeiculoParsed): boolean {
  return classificarPatio(v.patio) === "preparacao";
}

export type { FiltrosPrioridade };

export type VeiculosTableProps = {
  filtrosPrioridade?: FiltrosPrioridade | null;
};

export function VeiculosTable({ filtrosPrioridade }: VeiculosTableProps = {}) {
  const router = useRouter();
  const vState = useVeiculosTable({ filtrosPrioridade });
  const excel = useExcelConsolidado();
  const [bulkVeiculos, setBulkVeiculos] = useState<VeiculoParsed[] | null>(null);
  const [relatorioCustomOpen, setRelatorioCustomOpen] = useState(false);
  // Avaliação AA vigente (colunas "AA/NBS" do relatório customizado): buscada ao abrir o modal,
  // só para as placas do estoque. Sem a 060, fica vazia e as colunas caem para NBS.
  const [aaPorPlaca, setAaPorPlaca] = useState<ReadonlyMap<string, AvaliacaoAA>>(new Map());
  const [carregandoAA, setCarregandoAA] = useState(false);
  const [aaDisponivel, setAaDisponivel] = useState(true);
  // Só a busca mais recente vale (fechar/reabrir o modal no meio não libera o Exportar errado).
  const [reqAA] = useState(criarUltimaRequisicao);
  const [mesaOpen, setMesaOpen] = useState(false);
  // Vendedor é somente leitura (acesso-por-perfil D5/D6): sem FIPE em lote, cautelar em
  // massa, repasse e mesa. Exportações e relatórios continuam (o RLS recorta o escopo).
  const podeEditar = usePodeEditar();
  // Chave de reversão (PR 4a → sai no 4c): "anterior" = arrumação de antes, com o tema novo.
  const { layout, forcadoPorEnv, definir: definirLayout } = useLayoutEstoque();
  const novo = layout === "novo";

  const {
    isHydrated,
    veiculos,
    vendas,
    lojas,
    statusFiltro, setStatusFiltro,
    search, setSearch,
    filtroLoja, setFiltroLoja,
    filtroMarca, setFiltroMarca,
    filtroCor, setFiltroCor,
    filtroComb, setFiltroComb,
    filtroSituacao, setFiltroSituacao,
    filtroPatio, setFiltroPatio,
    filtroClasse, setFiltroClasse,
    filtroFipe, setFiltroFipe,
    filtroCautelar, setFiltroCautelar,
    avancadoOpen, setAvancadoOpen,
    anoMin, setAnoMin, anoMax, setAnoMax,
    kmMin, setKmMin, kmMax, setKmMax,
    precoMin, setPrecoMin, precoMax, setPrecoMax,
    diasMin, setDiasMin, diasMax, setDiasMax,
    sorting, setSorting,
    rowSelection, setRowSelection,
    lojasCods, marcas, cores, combs, patios, situacoes,
    classifMap,
    cautelares,
    flags,
    filtroFlag, setFiltroFlag,
    filtroRepasse, setFiltroRepasse,
    filtroReservado, setFiltroReservado,
    filtroConsignado, setFiltroConsignado,
    consignados,
    idadeMin, setIdadeMin, idadeMax, setIdadeMax,
    margemMin, setMargemMin, margemMax, setMargemMax,
    dataEntradaDe, setDataEntradaDe, dataEntradaAte, setDataEntradaAte,
    fipeBatch,
    chassisEmRepasse, marcarChassiEmRepasse,
    modoPrioridade, fecharModoPrioridade,
    filtered,
    kpis,
    limparFiltros,
    exportandoConf, exportandoGerencial, exportandoSelecao,
    handleExportarConferencia, handleExportarGerencial,
    exportarSelecionados, copiarPlacas,
    filtrosAvancadosAtivos, filtrosAtivos,
  } = vState;

  // Busca por placa/chassi completo de carro já vendido → faixa entre filtros e tabela.
  const avisoVendido = useMemo(
    () => avaliarAvisoVendido(search, vendas, veiculos, (cod) => lojas[cod]?.nome?.trim() || null),
    [search, vendas, veiculos, lojas],
  );

  // FIPE por chassi (normalizado) pro Relatório de Estoque Customizado (coluna
  // `fipe` — ver colunas-estoque.ts). Reusa o MESMO `fipeBatch` já carregado
  // pro filtro de FIPE da própria tela (sem fetch duplicado) e o MESMO
  // critério do Vendas Matriz (coletar-dados.ts): só entra quando
  // `plausibilidadeVerificada === true`.
  const fipePorChassi = useMemo(() => {
    const mapa = new Map<string, number>();
    if (fipeBatch?.items) {
      for (const item of Object.values(fipeBatch.items)) {
        if (item.plausibilidadeVerificada === true) {
          mapa.set(normalizarIdentificador(item.chassi), item.precoFipe);
        }
      }
    }
    return mapa;
  }, [fipeBatch]);
  // Coluna `fipe_confirmada`: critério estrito (`isFipeConfirmado`), sem mudar a `fipe` acima.
  const fipeConfirmadaPorChassi = useMemo(() => mapaFipeConfirmada(fipeBatch), [fipeBatch]);

  const columns = useMemo<ColumnDef<VeiculoParsed>[]>(() => [
    {
      id: "select",
      header: ({ table }) => (
        <input
          type="checkbox"
          checked={table.getIsAllPageRowsSelected()}
          ref={(el) => {
            if (el) el.indeterminate = table.getIsSomePageRowsSelected() && !table.getIsAllPageRowsSelected();
          }}
          onChange={table.getToggleAllPageRowsSelectedHandler()}
          onClick={(e) => e.stopPropagation()}
          aria-label="Selecionar todos da página"
          className="h-4 w-4 cursor-pointer rounded border-[var(--border-base)] accent-[var(--brand-700)]"
        />
      ),
      cell: ({ row }) => (
        <input
          type="checkbox"
          checked={row.getIsSelected()}
          onChange={row.getToggleSelectedHandler()}
          onClick={(e) => e.stopPropagation()}
          aria-label="Selecionar veículo"
          className="h-4 w-4 cursor-pointer rounded border-[var(--border-base)] accent-[var(--brand-700)]"
        />
      ),
      size: 32,
      enableSorting: false,
    },
    {
      header: "",
      id: "warn",
      cell: ({ row }) => ehPreparacao(row.original) ? <AlertTriangle className="h-4 w-4 text-amber-500" aria-label="Em PREPARAÇÃO" /> : null,
      size: 30,
      enableSorting: false,
    },
    { accessorKey: "cod_empresa", header: "Loja", cell: (info) => {
      const cod = info.getValue<number>();
      const nome = lojas[cod]?.nome?.trim();
      if (novo && nome) {
        // "NAVESA - AEROPORTO" em duas linhas (prefixo apagado): cabe a 1366 px sem rolagem.
        const i = nome.indexOf(" - ");
        if (i > 0) {
          return (
            <span className="block text-xs leading-tight" title={`${nome} · Cód: ${cod}`}>
              <span className="text-[var(--text-muted)]">{nome.slice(0, i)} -</span>
              <br />
              <span className="whitespace-nowrap">{nome.slice(i + 3)}</span>
            </span>
          );
        }
      }
      return (
        <span className="text-xs whitespace-nowrap">
          {nome ? <span title={`Cód: ${cod}`}>{nome}</span> : <span className="text-[var(--text-muted)] italic">Loja {cod}</span>}
        </span>
      );
    } },
    {
      accessorKey: "placa",
      header: "Placa",
      cell: ({ row }) => {
        const placa = row.original.placa;
        const emRepasse = chassisEmRepasse.has(row.original.chassi);
        const reservado = estaReservado(row.original);
        return (
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <Link href={`/veiculos/${row.original.chassi}`} onClick={(e) => e.stopPropagation()} className={cn("rounded font-mono text-xs hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-600)]", novo && "font-bold tracking-[0.04em] text-[var(--text-strong)]")}>{placa}</Link>
            {row.original.consignado && <SeloConsignado />}
            {reservado && (
              <span
                className="inline-flex items-center gap-0.5 rounded-full bg-red-100 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-red-800 dark:bg-red-950/40 dark:text-red-300"
                title={`Reservado — tem proposta ativa no NBS (cód. ${row.original.cod_proposta})`}
              >
                <BadgeAlert className="h-2.5 w-2.5" /> Reservado
              </span>
            )}
            {emRepasse && (
              <span
                className="inline-flex items-center gap-0.5 rounded-full bg-blue-100 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-blue-800 dark:bg-blue-950/40 dark:text-blue-300"
                title="Já existe um repasse ativo pra este carro"
              >
                <Repeat className="h-2.5 w-2.5" /> Em repasse
              </span>
            )}
          </span>
        );
      },
    },
    { accessorKey: "dias_patio", header: () => (<span title="Dias em estoque"><span aria-hidden="true">Dias</span><span className="sr-only">Dias em estoque</span></span>), cell: (info) => {
      const dias = info.getValue<number | null>();
      return <span className={cn("tabular-nums whitespace-nowrap text-xs", novo && dias != null && dias > 90 && "font-bold text-[var(--warn)]")} title={novo && dias != null && dias > 90 ? "Mais de 90 dias em estoque" : undefined}>{dias ?? "—"}</span>;
    }, size: 50 },
    { accessorKey: "marca", header: "Marca", cell: (info) => <span className="text-xs whitespace-nowrap">{info.getValue<string>()}</span> },
    {
      accessorKey: "modelo",
      header: "Modelo",
      cell: (info) => {
        const v = info.getValue<string>();
        return <span className="block max-w-[220px] truncate text-xs" title={v}>{v}</span>;
      },
      size: 220,
    },
    { accessorKey: "ano_modelo", header: "Ano", cell: (info) => <span className="tabular-nums text-xs">{info.getValue<number | null>() ?? "—"}</span>, size: 50 },
    { accessorKey: "km", header: "KM", cell: (info) => {
      const km = info.getValue<number | null>();
      if (km === null) return <span className="text-[var(--text-subtle)]">—</span>;
      const tone = km < 30000 ? "text-green-700 dark:text-green-400"
        : km < 80000 ? ""
        : km < 150000 ? "text-amber-700 dark:text-amber-400"
        : "text-red-700 dark:text-red-400";
      return <span className={cn("tabular-nums whitespace-nowrap text-xs", tone)}>{formatInt(km)}</span>;
    }, size: 70 },
    { accessorKey: "cor_externa", header: "Cor", cell: (info) => <span className="text-xs whitespace-nowrap">{info.getValue<string>()}</span> },
    { accessorKey: "patio", header: "Pátio", cell: (info) => <span className={cn("text-xs", novo ? "block max-w-[88px] leading-tight [overflow-wrap:anywhere]" : "whitespace-nowrap")}>{info.getValue<string>().trim()}</span> },
    {
      id: "custo_real",
      header: () => (<span title="Custo de entrada (NF de entrada − Ganhos indiretos)"><span aria-hidden="true">Custo</span><span className="sr-only">Custo de entrada</span></span>),
      cell: ({ row }) => {
        const v = calcularCustoReal(row.original.valor_aquisicao, row.original.valoriza);
        return <span className="tabular-nums whitespace-nowrap text-xs text-[var(--text-body)]" title="Custo de entrada (NF de entrada − Ganhos indiretos)">{formatBRL(v)}</span>;
      },
    },
    { accessorKey: "preco_venda", header: "Preço", cell: (info) => <span className={cn("tabular-nums whitespace-nowrap text-xs", novo && "font-semibold text-[var(--text-strong)]")} title="Preço de venda">{formatBRL(info.getValue<number | null>())}</span> },
  ], [lojas, chassisEmRepasse, novo]);

  // TanStack Table v8 retorna funções não-puras que o React Compiler não consegue memorizar.
  // Limitação conhecida — remover este disable quando migrarmos pra v9 (compatível).
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: filtered,
    columns,
    state: { sorting, rowSelection },
    onSortingChange: setSorting,
    onRowSelectionChange: setRowSelection,
    enableRowSelection: true,
    getRowId: (row) => row.chassi,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 25 } },
  });

  const selecionados = table.getSelectedRowModel().rows.map((r) => r.original);
  const previewBulk = useMemo(
    () => particionarParaBulkSubir(selecionados, chassisEmRepasse),
    [selecionados, chassisEmRepasse],
  );

  const handleLimparFiltros = () => {
    if (filtrosAtivos === 0) return;
    limparFiltros();
    showSuccessToast("Filtros limpos");
  };

  // Barra de ações da seleção em massa. Novo: presa no rodapé, depois da tabela. Anterior: presa no topo.
  const barraSelecao = selecionados.length > 0 ? (
      <div
        className={cn(
          "z-30 flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm print:hidden",
          novo
            // Novo: presa no rodapé da tela (protótipo `.selbar`), entra subindo em 150 ms (plano 4a).
            ? "sticky bottom-3 rounded-superficie border border-line2 bg-[var(--bg-surface)] shadow-[var(--shadow-lg)] transition-[opacity,translate] duration-150 ease-out starting:translate-y-3 starting:opacity-0 motion-reduce:transition-none"
            : "sticky top-2 rounded-lg border-2 border-[var(--brand-500)] bg-[var(--brand-50)] shadow-md dark:bg-[var(--brand-900)]/30",
        )}
      >
        <span className={cn("font-semibold", novo ? "text-[var(--text-strong)]" : "text-[var(--brand-900)] dark:text-[var(--brand-100)]")}>
          {selecionados.length} carro{selecionados.length === 1 ? "" : "s"} selecionado{selecionados.length === 1 ? "" : "s"}
        </span>
        {podeEditar && (
          <button
            type="button"
            onClick={() => {
              if (previewBulk.jaEmRepasse.length > 0) {
                showInfoToast(
                  `${previewBulk.jaEmRepasse.length} carro${previewBulk.jaEmRepasse.length === 1 ? "" : "s"} já em repasse — ignorado${previewBulk.jaEmRepasse.length === 1 ? "" : "s"}`,
                );
              }
              if (previewBulk.elegiveis.length === 0) return;
              setBulkVeiculos(previewBulk.elegiveis);
            }}
            disabled={previewBulk.elegiveis.length === 0}
            className="inline-flex items-center gap-1.5 rounded-md bg-[var(--brand-700)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--brand-800)] disabled:cursor-not-allowed disabled:opacity-50"
            title={previewBulk.elegiveis.length === 0 ? "Nenhum carro elegível (todos já em repasse)" : `Subir ${previewBulk.elegiveis.length} carro(s) pra repasse`}
          >
            <Repeat className="h-3.5 w-3.5" /> Marcar {previewBulk.elegiveis.length} pra subir
          </button>
        )}
        {podeEditar && previewBulk.jaEmRepasse.length > 0 && (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            {previewBulk.jaEmRepasse.length} já em repasse — ignorado{previewBulk.jaEmRepasse.length === 1 ? "" : "s"}
          </span>
        )}
        <button
          onClick={() => copiarPlacas(selecionados)}
          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs hover:bg-[var(--bg-muted)]"
        >
          <ClipboardCheck className="h-3 w-3" /> Copiar placas
        </button>
        <button
          onClick={() => exportarSelecionados(selecionados)}
          disabled={exportandoSelecao}
          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs hover:bg-[var(--bg-muted)] disabled:opacity-50"
        >
          <BarChart3 className="h-3 w-3" /> {exportandoSelecao ? "Exportando…" : "Exportar XLSX"}
        </button>
        <button
          type="button"
          onClick={() => setRowSelection({})}
          className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-strong)]"
          title="Limpar seleção"
        >
          <X className="h-3 w-3" /> Limpar seleção
        </button>
      </div>
  ) : null;

  if (!isHydrated) return <p className="text-sm text-[var(--text-muted)]">Carregando…</p>;

  if (veiculos.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-[var(--border-base)] bg-[var(--bg-surface)] p-12 text-center">
        <p className="text-[var(--text-muted)]">Nenhum relatório carregado nessa sessão.</p>
        {podeEditar && (
          <a href="/upload" className="mt-3 inline-block rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700">📤 Subir o XLSX do NBS</a>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {podeEditar && <FipeBatchRunner />}

      <div className="flex flex-wrap items-center gap-3">
        {novo ? (
          <SegmentedToggle<StatusFiltro>
            ariaLabel="Situação do estoque"
            valor={statusFiltro}
            onChange={setStatusFiltro}
            opcoes={[
              { valor: "all", label: `Tudo (${formatInt(kpis.totalQt)})` },
              { valor: "real", label: `Só estoque real (${formatInt(kpis.realQt)})` },
              { valor: "prep", label: `Só preparação (${formatInt(kpis.prepQt)})` },
            ]}
          />
        ) : (
        <div className="inline-flex rounded-lg border border-[var(--border-soft)] bg-[var(--bg-surface)] p-1">
          <SegBtn active={statusFiltro === "all"} onClick={() => setStatusFiltro("all")}>Tudo <span className="ml-1 text-xs opacity-70">({formatInt(kpis.totalQt)})</span></SegBtn>
          <SegBtn active={statusFiltro === "real"} onClick={() => setStatusFiltro("real")} accent="green">Só estoque real <span className="ml-1 text-xs opacity-70">({formatInt(kpis.realQt)})</span></SegBtn>
          <SegBtn active={statusFiltro === "prep"} onClick={() => setStatusFiltro("prep")} accent="amber">Só preparação <span className="ml-1 text-xs opacity-70">({formatInt(kpis.prepQt)})</span></SegBtn>
        </div>
        )}

        {modoPrioridade && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-red-300 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200">
            <AlertTriangle className="h-3 w-3" /> Prioridade Ford ativa
            <button onClick={fecharModoPrioridade} className="ml-0.5 rounded p-0.5 hover:bg-red-200/60 dark:hover:bg-red-900/40" aria-label="Remover filtro de prioridade Ford"><X className="h-3 w-3" /></button>
          </span>
        )}

        <div className="ml-auto flex items-center gap-3">
          <ExportDropdown
            disabled={exportandoConf || filtered.length === 0}
            trigger={<><ClipboardCheck className="h-4 w-4" /> {exportandoConf ? "Gerando…" : "Imprimir conferência"}</>}
            items={[
              { label: "XLSX", description: "Planilha editável", onSelect: () => handleExportarConferencia("xlsx") },
              { label: "PDF", description: "Pronto para imprimir", onSelect: () => handleExportarConferencia("pdf") },
            ]}
          />
          <ExportDropdown
            disabled={exportandoGerencial || excel.gerando || filtered.length === 0}
            trigger={<><BarChart3 className="h-4 w-4" /> {exportandoGerencial || excel.gerando ? "Gerando…" : "Relatório gerencial"}</>}
            items={[
              { label: "XLSX", description: "Planilha com totalizadores", onSelect: () => handleExportarGerencial("xlsx") },
              { label: "PDF", description: "Versão com bloco resumo", onSelect: () => handleExportarGerencial("pdf") },
              {
                label: "Excel consolidado (contabilidade)",
                description: "Resumo, Estoque, Vendas e Custos — todo o estoque, ignora filtros",
                disabled: !excel.disponivel || excel.gerando,
                onSelect: () => excel.gerar(),
              },
              // Gera rodada da mesa (grava em mesa_*): só admin.
              ...(podeEditar
                ? [
                    {
                      label: "Relatório da mesa",
                      description: "Excel p/ gerente e diretor preencherem Mínimo e Compre por",
                      selo: "novo" as const,
                      separadorAntes: true,
                      onSelect: () => setMesaOpen(true),
                    },
                  ]
                : []),
            ]}
          />
          <button
            type="button"
            onClick={() => {
              setRelatorioCustomOpen(true);
              setCarregandoAA(true);
              const n = reqAA.nova();
              // carregarAAVigente nunca lança e tem tempo-limite (cai para NBS).
              void carregarAAVigente(veiculos.map((v) => v.placa)).then((r) => {
                if (!reqAA.ehAtual(n)) return;
                setAaPorPlaca(r.porPlaca);
                setAaDisponivel(r.disponivel);
                setCarregandoAA(false);
              });
            }}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-2 rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-body)] hover:bg-[var(--bg-muted)] disabled:opacity-50"
          >
            <FileSpreadsheet className="h-4 w-4" /> Relatório customizado
          </button>
        </div>
      </div>

      {novo ? (
        <EstoqueKpis kpis={kpis} status={statusFiltro} onStatus={setStatusFiltro} controla={ID_TABELA} />
      ) : (
        <EstoqueKpisAnterior kpis={kpis} status={statusFiltro} />
      )}

      <FaixaConsignados
        resumo={consignados}
        soConsignados={filtroConsignado === "sim"}
        onAlternar={() => setFiltroConsignado(filtroConsignado === "sim" ? "all" : "sim")}
        controla={ID_TABELA}
      />

      <FiltrosVeiculos
        filtroLoja={filtroLoja} setFiltroLoja={setFiltroLoja} lojasCods={lojasCods} lojas={lojas}
        filtroMarca={filtroMarca} setFiltroMarca={setFiltroMarca} marcas={marcas}
        filtroSituacao={filtroSituacao} setFiltroSituacao={setFiltroSituacao} situacoes={situacoes}
        filtroConsignado={filtroConsignado} setFiltroConsignado={setFiltroConsignado}
        avancadoOpen={avancadoOpen} setAvancadoOpen={setAvancadoOpen} filtrosAvancadosAtivos={filtrosAvancadosAtivos}
        search={search} setSearch={setSearch}
        filtroCor={filtroCor} setFiltroCor={setFiltroCor} cores={cores}
        filtroComb={filtroComb} setFiltroComb={setFiltroComb} combs={combs}
        filtroPatio={filtroPatio} setFiltroPatio={setFiltroPatio} patios={patios}
        filtroClasse={filtroClasse} setFiltroClasse={setFiltroClasse}
        filtroFipe={filtroFipe} setFiltroFipe={setFiltroFipe}
        filtroCautelar={filtroCautelar} setFiltroCautelar={setFiltroCautelar}
        filtroFlag={filtroFlag} setFiltroFlag={setFiltroFlag}
        filtroRepasse={filtroRepasse} setFiltroRepasse={setFiltroRepasse}
        filtroReservado={filtroReservado} setFiltroReservado={setFiltroReservado}
        idadeMin={idadeMin} setIdadeMin={setIdadeMin} idadeMax={idadeMax} setIdadeMax={setIdadeMax}
        margemMin={margemMin} setMargemMin={setMargemMin} margemMax={margemMax} setMargemMax={setMargemMax}
        anoMin={anoMin} setAnoMin={setAnoMin} anoMax={anoMax} setAnoMax={setAnoMax}
        kmMin={kmMin} setKmMin={setKmMin} kmMax={kmMax} setKmMax={setKmMax}
        precoMin={precoMin} setPrecoMin={setPrecoMin} precoMax={precoMax} setPrecoMax={setPrecoMax}
        diasMin={diasMin} setDiasMin={setDiasMin} diasMax={diasMax} setDiasMax={setDiasMax}
        dataEntradaDe={dataEntradaDe} setDataEntradaDe={setDataEntradaDe} dataEntradaAte={dataEntradaAte} setDataEntradaAte={setDataEntradaAte}
        filtrosAtivos={filtrosAtivos} onLimparFiltros={handleLimparFiltros}
      />

      {/* Região viva sempre montada (leitor de tela anuncia quando a faixa aparece); vazia não ocupa espaço. */}
      <div role="status" className="empty:hidden">
        {avisoVendido && <AvisoVendido aviso={avisoVendido} />}
      </div>

      {!novo && barraSelecao}

      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <p className="text-sm text-[var(--text-body)]">
        {filtrosAtivos > 0 ? (
          filtered.length === 0 ? <>Sem resultados para estes filtros</> : <>Mostrando <strong>{formatInt(filtered.length)}</strong> de <strong>{formatInt(veiculos.length)}</strong> veículos</>
        ) : (
          <><strong>{formatInt(veiculos.length)}</strong> veículos no total</>
        )}
        {filtrosAtivos > 0 && <button onClick={handleLimparFiltros} className="ml-2 text-blue-700 underline dark:text-blue-400">Limpar filtros</button>}
      </p>
        {/* Chave de reversão por pessoa. Com a variável de ambiente ligada, todos ficam no anterior. */}
        {forcadoPorEnv ? (
          <span className="text-xs text-[var(--text-subtle)] print:hidden">Layout anterior (definido pelo administrador)</span>
        ) : (
          <button
            type="button"
            onClick={() => {
              definirLayout(novo ? "anterior" : "novo");
              showInfoToast(novo ? "Estoque no layout anterior. Para voltar, use \"Usar layout novo\"." : "Estoque no layout novo.");
            }}
            className="rounded text-xs text-[var(--text-muted)] underline-offset-2 hover:text-[var(--text-strong)] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acc print:hidden"
            title={novo ? "Volta a arrumação de antes do Estoque (cards e tabela). Vale só para você, neste navegador." : "Volta ao layout novo do Estoque"}
          >
            {novo ? "Voltar ao layout anterior" : "Usar layout novo"}
          </button>
        )}
      </div>

      {/* Mobile: card view (md:hidden) */}
      <div className="space-y-2 md:hidden">
        {table.getRowModel().rows.length === 0 ? (
          <p className="rounded-lg border border-dashed border-[var(--border-base)] bg-[var(--bg-surface)] p-6 text-center text-sm text-[var(--text-muted)]">
            Nenhum veículo nessa página.
          </p>
        ) : (
          table.getRowModel().rows.map((row) => {
            const emRepasse = chassisEmRepasse.has(row.original.chassi);
            return (
              <div key={row.id} className={cn(emRepasse && "opacity-60")}>
                <VeiculoCardMobile
                  veiculo={row.original}
                  loja={lojas[row.original.cod_empresa]}
                  classif={classifMap.get(row.original.chassi) ?? null}
                  cautelar={cautelares[row.original.chassi] ?? null}
                  flags={flags[row.original.chassi] ?? null}
                  fipeItem={fipeBatch?.items?.[row.original.chassi] ?? null}
                  selecionado={row.getIsSelected()}
                  onToggleSelect={() => row.toggleSelected()}
                />
              </div>
            );
          })
        )}
        {/* Paginação mobile */}
        <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-soft)] bg-[var(--bg-surface)] px-3 py-2 text-xs">
          <span>Página {table.getState().pagination.pageIndex + 1} de {table.getPageCount() || 1}</span>
          <div className="flex gap-1">
            <button onClick={() => table.previousPage()} disabled={!table.getCanPreviousPage()} className="rounded border border-[var(--border-soft)] px-3 py-1.5 disabled:opacity-40">‹ Anterior</button>
            <button onClick={() => table.nextPage()} disabled={!table.getCanNextPage()} className="rounded border border-[var(--border-soft)] px-3 py-1.5 disabled:opacity-40">Próxima ›</button>
          </div>
        </div>
      </div>

      {/* Desktop: tabela densa (oculta em mobile) */}
      <div id={ID_TABELA} className={cn("hidden overflow-hidden bg-[var(--bg-surface)] md:block", novo ? "rounded-superficie border border-line" : "rounded-lg border border-[var(--border-soft)]")}>
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className={cn("border-b border-[var(--border-soft)]", novo ? "bg-surf2" : "bg-[var(--bg-muted)]")}>
              {table.getHeaderGroups().map((hg) => (
                <tr key={hg.id}>
                  {hg.headers.map((h) => (
                    <th key={h.id} style={{ width: h.column.columnDef.size }} aria-sort={h.column.getIsSorted() === "asc" ? "ascending" : h.column.getIsSorted() === "desc" ? "descending" : undefined} className={cn("px-2 text-left whitespace-nowrap", novo ? "py-2.5 text-xs font-semibold text-[var(--text-muted)]" : "py-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-body)]")}>
                      {h.column.getCanSort() ? (
                        <button onClick={h.column.getToggleSortingHandler()} className="inline-flex items-center gap-1 hover:text-[var(--text-strong)]">
                          {flexRender(h.column.columnDef.header, h.getContext())}
                          {h.column.getIsSorted() === "asc" ? <ArrowUp className="h-3 w-3" /> : h.column.getIsSorted() === "desc" ? <ArrowDown className="h-3 w-3" /> : <ArrowUpDown className="h-3 w-3 opacity-40" />}
                        </button>
                      ) : flexRender(h.column.columnDef.header, h.getContext())}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody>
              {table.getRowModel().rows.map((row) => {
                const emRepasse = chassisEmRepasse.has(row.original.chassi);
                return (
                  <tr
                    key={row.id}
                    onClick={() => router.push(`/veiculos/${row.original.chassi}`)}
                    className={cn(
                      "cursor-pointer border-b border-[var(--border-soft)] last:border-0 hover:bg-[var(--bg-muted)]",
                      emRepasse && "opacity-60",
                    )}
                    title={emRepasse ? "Carro em repasse ativo" : "Ver detalhe"}
                  >
                    {row.getVisibleCells().map((cell) => (
                      <td key={cell.id} className={cn("px-2 align-middle", novo ? "py-2" : "py-1.5")}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-[var(--border-soft)] bg-[var(--bg-muted)] px-3 py-2 text-xs">
          <span>Página {table.getState().pagination.pageIndex + 1} de {table.getPageCount() || 1}</span>
          <div className="flex gap-1">
            <button onClick={() => table.previousPage()} disabled={!table.getCanPreviousPage()} className="rounded border px-2 py-1 disabled:opacity-40">‹</button>
            <button onClick={() => table.nextPage()} disabled={!table.getCanNextPage()} className="rounded border px-2 py-1 disabled:opacity-40">›</button>
          </div>
        </div>
      </div>
      {novo && barraSelecao}
      <ResumoPorDimensao veiculos={filtered} lojas={lojas} />

      {podeEditar && bulkVeiculos && (
        <BulkMarcarRepasseModal
          veiculos={bulkVeiculos}
          open={true}
          onClose={(processados) => {
            setBulkVeiculos(null);
            // Limpa SÓ os processados (sucesso + 23505). Quem sobrou (falha)
            // continua marcado pro próximo retry.
            if (processados.length > 0) {
              setRowSelection((prev) => {
                const next = { ...prev };
                for (const chassi of processados) delete next[chassi];
                return next;
              });
            }
          }}
          onRepasseCriado={(chassi, repasseId) => {
            marcarChassiEmRepasse(chassi, repasseId);
          }}
        />
      )}

      <ConfigurarRelatorioEstoqueModal
        open={relatorioCustomOpen}
        onClose={() => {
          reqAA.cancelar();
          setCarregandoAA(false);
          setRelatorioCustomOpen(false);
        }}
        veiculos={filtered.map((v) =>
          montarLinha(v, {
            nomeLoja: (cod) => lojas[cod]?.nome?.trim() ?? null,
            fipe: fipePorChassi,
            fipeConfirmada: fipeConfirmadaPorChassi,
            aaPorPlaca,
          }),
        )}
        carregandoAA={carregandoAA}
        aaIndisponivel={!carregandoAA && !aaDisponivel}
        filtroLoja={
          filtroLoja === "all"
            ? "TODAS"
            : lojas[Number(filtroLoja)]?.nome?.trim() || `Loja ${filtroLoja}`
        }
        periodoEntrada={rotuloPeriodoEntrada(dataEntradaDe, dataEntradaAte)}
        filtroSalvo={podeEditar && relatorioCustomOpen ? filtroSalvoDaTela(
          {
            filtroLoja, filtroMarca, filtroCor, filtroComb, filtroSituacao, filtroPatio,
            filtroClasse, filtroFipe, filtroCautelar, filtroFlag, filtroRepasse, filtroReservado, filtroConsignado,
            anoMin, anoMax, kmMin, kmMax, precoMin, precoMax, diasMin, diasMax,
            idadeMin, idadeMax, margemMin, margemMax, dataEntradaDe, dataEntradaAte, search,
          },
          { statusFiltro, modoPrioridade: modoPrioridade != null },
        ) : undefined}
      />

      {podeEditar && mesaOpen && (
        <GerarRodadaModal
          open={mesaOpen}
          onClose={() => setMesaOpen(false)}
          veiculos={filtered.map((v) => ({
            ...v,
            empresa_nome: lojas[v.cod_empresa]?.nome?.trim() ?? null,
            fipe: fipePorChassi.get(normalizarIdentificador(v.chassi)) ?? null,
          }))}
          filtros={descreverFiltros({
            filtros: filtrosDaTela({
              filtroLoja, filtroMarca, filtroCor, filtroComb, filtroSituacao, filtroPatio,
              filtroClasse, filtroFipe, filtroCautelar, filtroFlag, filtroRepasse, filtroReservado, filtroConsignado,
              anoMin, anoMax, kmMin, kmMax, precoMin, precoMax, diasMin, diasMax,
              idadeMin, idadeMax, margemMin, margemMax, dataEntradaDe, dataEntradaAte, search,
            }),
            status: statusFiltro,
            lojaNome: filtroLoja === "all" ? null : lojas[Number(filtroLoja)]?.nome?.trim() || `Loja ${filtroLoja}`,
            prioridadeFord: modoPrioridade != null,
          })}
        />
      )}
    </div>
  );
}

function SegBtn({ active, onClick, children, accent }: { active: boolean; onClick: () => void; children: React.ReactNode; accent?: "green" | "amber" }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "rounded-md px-3 py-1 text-xs font-medium transition",
        active
          ? accent === "green"
            ? "bg-green-100 text-green-800 dark:bg-green-950/40 dark:text-green-300"
            : accent === "amber"
              ? "bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
              : "bg-[var(--bg-muted)] text-[var(--text-strong)]"
          : "text-[var(--text-muted)] hover:text-[var(--text-body)]",
      )}
    >
      {children}
    </button>
  );
}
