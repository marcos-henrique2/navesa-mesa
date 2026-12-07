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
import { ArrowUpDown, ArrowUp, ArrowDown, AlertTriangle, X, ClipboardCheck, BarChart3, Repeat, BadgeAlert, Download, MoreHorizontal, ChevronRight, FilterX } from "lucide-react";
import { useRouter } from "next/navigation";
import { classificarPatio } from "@/lib/inventory/status";
import { normalizarIdentificador } from "@/lib/utils/placa";
import { estaReservado } from "@/lib/inventory/reservado";
import { cn, formatBRL, formatInt } from "@/lib/utils";
import { calcularCustoReal } from "@/lib/export/custo-real";
import { ResumoPorDimensao } from "./ResumoPorDimensao";
import { PageHeader } from "./AppShell";
import { SaudeDadosChips } from "./veiculos/SaudeDadosChips";
import { useFipeBatchAcoes } from "./veiculos/useFipeBatchAcoes";
import { useCautelarAcoes } from "./veiculos/useCautelarAcoes";
import { useExcelConsolidado } from "./veiculos/useExcelConsolidado";
import type { VeiculoParsed } from "@/lib/parsers/nbs-xlsx";
import { ExportDropdown } from "./ui/ExportDropdown";
import { useVeiculosTable, type FiltrosPrioridade } from "./veiculos/useVeiculosTable";
import { FiltrosVeiculos } from "./veiculos/FiltrosVeiculos";
import { VeiculoCardMobile } from "./veiculos/VeiculoCardMobile";
import { BulkMarcarRepasseModal } from "./repasses/BulkMarcarRepasseModal";
import { ConfigurarRelatorioEstoqueModal } from "./veiculos/ConfigurarRelatorioEstoqueModal";
import { particionarParaBulkSubir } from "@/lib/repasses/bulk";
import { showInfoToast, showSuccessToast } from "./ui/Toast";

function ehPreparacao(v: VeiculoParsed): boolean {
  return classificarPatio(v.patio) === "preparacao";
}

export type { FiltrosPrioridade };

export type VeiculosTableProps = {
  filtrosPrioridade?: FiltrosPrioridade | null;
  /** Chip "Ford: N subprecificados" → "Ver lista filtrada". */
  onAtivarPrioridadeFord?: (codsLoja: number[]) => void;
};

const TITULO = "Estoque de veículos";
const SUBTITULO = "Estoque atual sincronizado do NBS";

export function VeiculosTable({ filtrosPrioridade, onAtivarPrioridadeFord }: VeiculosTableProps = {}) {
  const router = useRouter();
  const vState = useVeiculosTable({ filtrosPrioridade });
  const fipeAcoes = useFipeBatchAcoes();
  const cautelarAcoes = useCautelarAcoes();
  const excel = useExcelConsolidado();
  const [bulkVeiculos, setBulkVeiculos] = useState<VeiculoParsed[] | null>(null);
  const [relatorioCustomOpen, setRelatorioCustomOpen] = useState(false);

  const {
    isHydrated,
    veiculos,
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
    idadeMin, setIdadeMin, idadeMax, setIdadeMax,
    margemMin, setMargemMin, margemMax, setMargemMax,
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
            <span className="font-mono text-xs">{placa}</span>
            {reservado && (
              <span
                className="inline-flex items-center gap-0.5 rounded-full bg-red-100 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-red-800 dark:bg-red-950/40 dark:text-red-300"
                title={`Reservado — tem proposta ativa no NBS (cód. ${row.original.cod_proposta})`}
              >
                <BadgeAlert className="h-2.5 w-2.5" /> Reservado
              </span>
            )}
            {emRepasse && (
              <span
                className="inline-flex items-center gap-0.5 rounded-full bg-blue-100 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-blue-800 dark:bg-blue-950/40 dark:text-blue-300"
                title="Já existe um repasse ativo pra este carro"
              >
                <Repeat className="h-2.5 w-2.5" /> Em repasse
              </span>
            )}
          </span>
        );
      },
    },
    { accessorKey: "dias_patio", header: "Dias pátio", cell: (info) => <span className="tabular-nums whitespace-nowrap text-xs">{info.getValue<number | null>() ?? "—"}</span>, size: 50 },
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
    { accessorKey: "patio", header: "Pátio", cell: (info) => <span className="text-xs whitespace-nowrap">{info.getValue<string>().trim()}</span> },
    {
      id: "custo_real",
      header: "Custo Real",
      cell: ({ row }) => {
        const v = calcularCustoReal(row.original.valor_aquisicao, row.original.valoriza);
        return <span className="tabular-nums whitespace-nowrap text-xs text-[var(--text-body)]" title="Custo Real (Entrada − Valoriza)">{formatBRL(v)}</span>;
      },
    },
    { accessorKey: "preco_venda", header: "Preço", cell: (info) => <span className="tabular-nums whitespace-nowrap text-xs" title="Preço de venda">{formatBRL(info.getValue<number | null>())}</span> },
  ], [lojas, chassisEmRepasse]);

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

  if (!isHydrated) {
    return (
      <>
        <PageHeader title={TITULO} subtitle={SUBTITULO} />
        <p className="px-4 py-6 text-sm text-[var(--text-muted)]">Carregando…</p>
      </>
    );
  }

  if (veiculos.length === 0) {
    return (
      <>
        <PageHeader title={TITULO} subtitle={SUBTITULO} />
        <div className="px-4 py-6">
          <div className="rounded-lg border border-dashed border-[var(--border-base)] bg-[var(--bg-surface)] p-12 text-center">
            <p className="text-[var(--text-muted)]">Nenhum carro no estoque ainda.</p>
            <p className="mt-1 text-sm text-[var(--text-muted)]">O estoque chega sozinho pelo sync com o NBS, a cada 2h.</p>
          </div>
        </div>
      </>
    );
  }

  const semResultado = filtered.length === 0;
  const acoesHeader = (
    <div className="flex items-center gap-2">
      <ExportDropdown
        disabled={exportandoConf || exportandoGerencial || excel.gerando}
        buttonClassName="rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-3 py-2 text-sm font-medium text-[var(--text-body)] hover:bg-[var(--bg-muted)]"
        trigger={
          <>
            <Download className="h-4 w-4" aria-hidden="true" />
            {exportandoConf || exportandoGerencial || excel.gerando ? "Gerando…" : "Exportar"}
          </>
        }
        items={[
          { label: "Imprimir conferência (PDF)", disabled: semResultado, description: "Pronto para imprimir", icon: <ClipboardCheck className="h-4 w-4" />, onSelect: () => handleExportarConferencia("pdf") },
          { label: "Conferência (XLSX)", disabled: semResultado, description: "Planilha editável", icon: <ClipboardCheck className="h-4 w-4" />, onSelect: () => handleExportarConferencia("xlsx") },
          { label: "Relatório gerencial (XLSX)", disabled: semResultado, description: "Planilha com totalizadores", icon: <BarChart3 className="h-4 w-4" />, onSelect: () => handleExportarGerencial("xlsx") },
          { label: "Relatório gerencial (PDF)", disabled: semResultado, description: "Versão com bloco resumo", icon: <BarChart3 className="h-4 w-4" />, onSelect: () => handleExportarGerencial("pdf") },
          { label: "Relatório customizado…", disabled: semResultado, description: "Você escolhe as colunas", icon: <Download className="h-4 w-4" />, onSelect: () => setRelatorioCustomOpen(true) },
          {
            label: "Excel consolidado (contabilidade)",
            description: "1 arquivo com Resumo, Estoque, Vendas e Custos — todo o estoque, ignora filtros",
            icon: <Download className="h-4 w-4" />,
            disabled: !excel.disponivel,
            onSelect: () => excel.gerar(),
          },
        ]}
      />
      <ExportDropdown
        hideChevron
        ariaLabel="Mais ações do estoque"
        title="Mais ações"
        buttonClassName="rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] p-2 text-[var(--text-body)] hover:bg-[var(--bg-muted)]"
        trigger={<MoreHorizontal className="h-4 w-4" aria-hidden="true" />}
        items={[
          {
            label: cautelarAcoes.importando ? "Importando cautelar…" : "Importar planilha de cautelar",
            description: "XLSX com placa e status do laudo",
            disabled: cautelarAcoes.importando,
            onSelect: cautelarAcoes.escolherPlanilha,
          },
          {
            label: "Marcar todos sem cautelar como Aprovado",
            description: `${formatInt(cautelarAcoes.semCautelar)} carro${cautelarAcoes.semCautelar === 1 ? "" : "s"} sem definição — pede confirmação`,
            onSelect: cautelarAcoes.aprovarTodos,
          },
          {
            label: fipeAcoes.rodando ? "FIPE buscando…" : fipeAcoes.batch ? "Atualizar FIPE" : "Buscar FIPE",
            description: "Compara o estoque com a FIPE atual (~2 min)",
            disabled: fipeAcoes.rodando,
            onSelect: () => fipeAcoes.rodar(),
          },
          {
            label: "FIPE: forçar re-busca",
            description: "Descarta o cache e busca tudo de novo — pede confirmação",
            disabled: fipeAcoes.rodando,
            onSelect: fipeAcoes.forcarRebusca,
          },
        ]}
      />
      <input
        ref={cautelarAcoes.fileInputRef}
        type="file"
        accept=".xlsx,.xls"
        onChange={cautelarAcoes.onFile}
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
      />
    </div>
  );

  return (
    <>
    <PageHeader title={TITULO} subtitle={SUBTITULO} action={acoesHeader} />
    <div className="w-full space-y-4 px-4 py-6">
      {/* Cards = filtro de status (substituem as abas Tudo/Real/Preparação) */}
      <div className="grid gap-3 md:grid-cols-3" role="group" aria-label="Filtrar por status do estoque">
        <KpiFiltro tone="green" title="Estoque REAL" value={formatBRL(kpis.realRs)} subtitle={`${formatInt(kpis.realQt)} carros · custo`} active={statusFiltro === "real"} onClick={() => setStatusFiltro(statusFiltro === "real" ? "all" : "real")} />
        <KpiFiltro tone="amber" title="Em PREPARAÇÃO" value={formatBRL(kpis.prepRs)} subtitle={`${formatInt(kpis.prepQt)} carros · custo`} active={statusFiltro === "prep"} onClick={() => setStatusFiltro(statusFiltro === "prep" ? "all" : "prep")} />
        <KpiFiltro tone="zinc" title="TOTAL" value={formatBRL(kpis.totalRs)} subtitle={`${formatInt(kpis.totalQt)} carros · custo de fábrica`} active={statusFiltro === "all"} onClick={() => setStatusFiltro("all")} />
      </div>

      <FiltrosVeiculos
        filtroLoja={filtroLoja} setFiltroLoja={setFiltroLoja} lojasCods={lojasCods} lojas={lojas}
        filtroMarca={filtroMarca} setFiltroMarca={setFiltroMarca} marcas={marcas}
        filtroSituacao={filtroSituacao} setFiltroSituacao={setFiltroSituacao} situacoes={situacoes}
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
        filtrosAtivos={filtrosAtivos} onLimparFiltros={handleLimparFiltros}
      />

      <div className="flex flex-wrap items-center gap-2">
        <SaudeDadosChips fipe={fipeAcoes} cautelar={cautelarAcoes} onVerFordFiltrado={(cods) => onAtivarPrioridadeFord?.(cods)} />
        {modoPrioridade && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-red-300 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200">
            <AlertTriangle className="h-3 w-3" aria-hidden="true" /> Filtro Prioridade Ford ativo
            <button onClick={fecharModoPrioridade} className="ml-0.5 rounded p-0.5 hover:bg-red-200/60 dark:hover:bg-red-900/40" aria-label="Remover filtro de prioridade Ford"><X className="h-3 w-3" /></button>
          </span>
        )}
      </div>

      {selecionados.length > 0 && (
        <div className="sticky top-2 z-30 flex flex-wrap items-center gap-2 rounded-lg border-2 border-[var(--brand-500)] bg-[var(--brand-50)] px-4 py-2.5 text-sm shadow-md dark:bg-[var(--brand-900)]/30">
          <span className="font-semibold text-[var(--brand-900)] dark:text-[var(--brand-100)]">
            {selecionados.length} carro{selecionados.length === 1 ? "" : "s"} selecionado{selecionados.length === 1 ? "" : "s"}
          </span>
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
          {previewBulk.jaEmRepasse.length > 0 && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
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
      )}

      {semResultado ? (
        <div className="rounded-lg border border-dashed border-[var(--border-base)] bg-[var(--bg-surface)] p-10 text-center">
          <p className="font-medium text-[var(--text-strong)]">Nenhum carro com esses filtros</p>
          <button
            type="button"
            onClick={() => {
              limparFiltros();
              setStatusFiltro("all");
              if (modoPrioridade) fecharModoPrioridade();
              showSuccessToast("Filtros limpos");
            }}
            className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-3 py-1.5 text-sm font-medium text-[var(--text-body)] hover:bg-[var(--bg-muted)]"
          >
            <FilterX className="h-4 w-4" aria-hidden="true" /> Limpar filtros
          </button>
        </div>
      ) : (
      <>
      <p className="text-sm text-[var(--text-body)]">
        {filtered.length < veiculos.length ? (
          <>Mostrando <strong>{formatInt(filtered.length)}</strong> de <strong>{formatInt(veiculos.length)}</strong> veículos</>
        ) : (
          <><strong>{formatInt(veiculos.length)}</strong> veículos no total</>
        )}
        {filtrosAtivos > 0 && <button onClick={handleLimparFiltros} className="ml-2 text-blue-700 underline dark:text-blue-400">Limpar filtros</button>}
      </p>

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
      <div className="hidden overflow-hidden rounded-lg border border-[var(--border-soft)] bg-[var(--bg-surface)] md:block">
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="border-b border-[var(--border-soft)] bg-[var(--bg-muted)]">
              {table.getHeaderGroups().map((hg) => (
                <tr key={hg.id}>
                  {hg.headers.map((h) => (
                    <th key={h.id} style={{ width: h.column.columnDef.size }} className="px-2 py-1.5 text-left text-[10px] font-semibold uppercase tracking-wide text-[var(--text-body)] whitespace-nowrap">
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
                      <td key={cell.id} className="px-2 py-1.5 align-middle">{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>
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

      {/* Resumo agregado: recolhido por padrão (era um bloco sempre aberto embaixo da tabela) */}
      <details className="group rounded-lg border border-[var(--border-soft)] bg-[var(--bg-surface)]">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-medium text-[var(--text-strong)] [&::-webkit-details-marker]:hidden">
          <ChevronRight className="h-4 w-4 text-[var(--text-subtle)] transition-transform group-open:rotate-90" aria-hidden="true" />
          Resumo agregado
          <span className="text-xs font-normal text-[var(--text-muted)]">por marca, loja, pátio…</span>
        </summary>
        <div className="border-t border-[var(--border-soft)] p-4">
          <ResumoPorDimensao veiculos={filtered} lojas={lojas} />
        </div>
      </details>
      </>
      )}

      {bulkVeiculos && (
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
        onClose={() => setRelatorioCustomOpen(false)}
        veiculos={filtered.map((v) => ({
          ...v,
          empresa_nome: lojas[v.cod_empresa]?.nome?.trim() ?? null,
          fipe: fipePorChassi.get(normalizarIdentificador(v.chassi)) ?? null,
        }))}
        filtroLoja={
          filtroLoja === "all"
            ? "TODAS"
            : lojas[Number(filtroLoja)]?.nome?.trim() || `Loja ${filtroLoja}`
        }
      />
    </div>
    </>
  );
}

function KpiFiltro({ tone, title, value, subtitle, active, onClick }: { tone: "green" | "amber" | "zinc"; title: string; value: string; subtitle: string; active: boolean; onClick: () => void }) {
  const tones = {
    green: { bg: "from-green-50 to-[var(--bg-surface)] dark:from-green-950/20", bar: "bg-green-500", text: "text-green-700 dark:text-green-400" },
    amber: { bg: "from-amber-50 to-[var(--bg-surface)] dark:from-amber-950/20", bar: "bg-amber-500", text: "text-amber-700 dark:text-amber-400" },
    zinc: { bg: "from-[var(--brand-50)] to-[var(--bg-surface)] dark:from-[var(--brand-950)]/20", bar: "bg-[var(--brand-600)]", text: "text-[var(--brand-700)] dark:text-[var(--brand-400)]" },
  };
  const t = tones[tone];
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "relative overflow-hidden rounded-xl border bg-gradient-to-br p-4 text-left shadow-[var(--shadow-sm)] transition hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-500)]",
        t.bg,
        active ? "border-[var(--brand-500)] ring-1 ring-[var(--brand-500)]" : "border-[var(--border-soft)]",
      )}
    >
      <span className={cn("absolute left-0 top-0 h-full w-1", t.bar)} aria-hidden="true" />
      <span className={cn("flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider", t.text)}>
        {title}
        {active && tone !== "zinc" && <span className="rounded-full bg-[var(--bg-surface)] px-1.5 py-0.5 text-[9px] normal-case tracking-normal text-[var(--text-body)]">✓ filtrando</span>}
      </span>
      <span className="mt-1 block text-xl font-bold tabular-nums tracking-tight text-[var(--text-strong)]">{value}</span>
      <span className="block text-[11px] text-[var(--text-muted)]">{subtitle}</span>
    </button>
  );
}
