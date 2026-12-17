"use client";

import { useMemo, useState } from "react";
import { useInventory } from "@/lib/store/inventory";
import { classificarPatio } from "@/lib/inventory/status";
import { classificarVeiculo, contarPorModelo, type Classe } from "@/lib/pricing/classificacao";
import type { VeiculoParsed } from "@/lib/parsers/nbs-xlsx";
import { useFipeBatch } from "@/lib/fipe/useFipeBatch";
import { isFipeConfirmado, precoFipeConfiavel } from "@/lib/fipe/batch";
import { useCautelares, type StatusCautelar } from "@/lib/inventory/cautelar";
import { useFlagsTodas } from "@/lib/data/flags-veiculo";
import { filtrosDaTela, type ApoioFiltrosEstoque } from "@/lib/inventory/filtros-estoque";
import { filtrarEstoque } from "@/lib/inventory/filtrar-estoque";
import { useChassisEmRepasse } from "@/lib/repasses/useChassisEmRepasse";
import { computarDiagnosticoLista, type DiagnosticoStatus } from "@/lib/pricing/diagnostico";
import { calcularMedianasKm } from "@/lib/pricing/medianas";
import { usePersistedState } from "@/lib/hooks/usePersistedState";
import { showSuccessToast, showErrorToast } from "../ui/Toast";
import type { SortingState, RowSelectionState } from "@tanstack/react-table";
import { aplicarLimparFiltros } from "./filtros-iniciais";
import { resumirConsignados } from "@/lib/veiculos/consignados-estoque";

function todayISOLocal(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export type StatusFiltro = "all" | "real" | "prep";

export type FiltrosPrioridade = {
  codsLoja: number[];
  statusAtencao: true;
  nonce: number;
};

const STATUS_ATENCAO_DIAG: ReadonlySet<DiagnosticoStatus> = new Set([
  "subprecificado",
  "subprecificado_grave",
  "negativo",
]);

function ehPreparacao(v: VeiculoParsed): boolean {
  return classificarPatio(v.patio) === "preparacao";
}

export type UseVeiculosTableProps = {
  filtrosPrioridade?: FiltrosPrioridade | null;
};

export function useVeiculosTable({ filtrosPrioridade }: UseVeiculosTableProps = {}) {
  const { veiculos, vendas, lojas, isHydrated } = useInventory();

  const [statusFiltro, setStatusFiltro] = usePersistedState<StatusFiltro>("veiculos:statusFiltro", "all");
  const [search, setSearch] = usePersistedState<string>("veiculos:search", "");
  const [filtroLoja, setFiltroLoja] = usePersistedState<string>("veiculos:filtroLoja", "all");
  const [filtroMarca, setFiltroMarca] = usePersistedState<string>("veiculos:filtroMarca", "all");
  const [filtroCor, setFiltroCor] = usePersistedState<string>("veiculos:filtroCor", "all");
  const [filtroComb, setFiltroComb] = usePersistedState<string>("veiculos:filtroComb", "all");
  const [filtroSituacao, setFiltroSituacao] = usePersistedState<string>("veiculos:filtroSituacao", "all");
  const [filtroPatio, setFiltroPatio] = usePersistedState<string>("veiculos:filtroPatio", "all");
  const [filtroClasse, setFiltroClasse] = usePersistedState<"all" | Classe | "showroom" | "repasse">("veiculos:filtroClasse", "all");
  const [filtroFipe, setFiltroFipe] = usePersistedState<"all" | "acima" | "abaixo" | "sem">("veiculos:filtroFipe", "all");
  const [filtroCautelar, setFiltroCautelar] = usePersistedState<"all" | StatusCautelar | "sem">("veiculos:filtroCautelar", "all");
  const [filtroFlag, setFiltroFlag] = usePersistedState<"all" | "promocao" | "brinde" | "qualquer">("veiculos:filtroFlag", "all");
  const [filtroRepasse, setFiltroRepasse] = usePersistedState<"all" | "sim" | "nao">("veiculos:filtroRepasse", "all");
  const [filtroReservado, setFiltroReservado] = usePersistedState<"all" | "sim" | "nao">("veiculos:filtroReservado", "all");
  // Consignado (065): "sim" = só consignados, "nao" = sem consignados.
  const [filtroConsignado, setFiltroConsignado] = usePersistedState<"all" | "sim" | "nao">("veiculos:filtroConsignado", "all");
  const [idadeMin, setIdadeMin] = usePersistedState<string>("veiculos:idadeMin", "");
  const [idadeMax, setIdadeMax] = usePersistedState<string>("veiculos:idadeMax", "");
  const [margemMin, setMargemMin] = usePersistedState<string>("veiculos:margemMin", "");
  const [margemMax, setMargemMax] = usePersistedState<string>("veiculos:margemMax", "");
  const [dataEntradaDe, setDataEntradaDe] = usePersistedState<string>("veiculos:dataEntradaDe", "");
  const [dataEntradaAte, setDataEntradaAte] = usePersistedState<string>("veiculos:dataEntradaAte", "");

  // Nonce do último filtrosPrioridade que o usuário "fechou" manualmente (via Limpar filtros)
  // Deriva modoPrioridade do prop, exceto se já foi fechado pra esse nonce.
  const [nonceFechado, setNonceFechado] = useState<number | null>(null);
  const modoPrioridade = useMemo<{ codsLoja: number[] } | null>(() => {
    if (!filtrosPrioridade) return null;
    if (filtrosPrioridade.nonce === nonceFechado) return null;
    return { codsLoja: filtrosPrioridade.codsLoja };
  }, [filtrosPrioridade, nonceFechado]);
  const fecharModoPrioridade = () => {
    if (filtrosPrioridade) setNonceFechado(filtrosPrioridade.nonce);
  };

  const fipeBatch = useFipeBatch();
  const cautelares = useCautelares();
  const flags = useFlagsTodas();
  const { chassisEmRepasse, marcarLocalmente: marcarChassiEmRepasse, refresh: refreshChassisEmRepasse } = useChassisEmRepasse();
  const [avancadoOpen, setAvancadoOpen] = useState(false);
  const [anoMin, setAnoMin] = usePersistedState<string>("veiculos:anoMin", "");
  const [anoMax, setAnoMax] = usePersistedState<string>("veiculos:anoMax", "");
  const [kmMin, setKmMin] = usePersistedState<string>("veiculos:kmMin", "");
  const [kmMax, setKmMax] = usePersistedState<string>("veiculos:kmMax", "");
  const [precoMin, setPrecoMin] = usePersistedState<string>("veiculos:precoMin", "");
  const [precoMax, setPrecoMax] = usePersistedState<string>("veiculos:precoMax", "");
  const [diasMin, setDiasMin] = usePersistedState<string>("veiculos:diasMin", "");
  const [diasMax, setDiasMax] = usePersistedState<string>("veiculos:diasMax", "");
  const [sorting, setSorting] = useState<SortingState>([]);
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});

  const lojasCods = useMemo(() => [...new Set(veiculos.map((v) => v.cod_empresa))].sort((a, b) => a - b), [veiculos]);
  const marcas = useMemo(() => [...new Set(veiculos.map((v) => v.marca).filter((m): m is string => !!m))].sort(), [veiculos]);
  const cores = useMemo(() => [...new Set(veiculos.map((v) => v.cor_externa).filter((c): c is string => !!c))].sort(), [veiculos]);
  const combs = useMemo(() => [...new Set(veiculos.map((v) => v.combustivel).filter((c): c is string => !!c))].sort(), [veiculos]);
  const patios = useMemo(() => [...new Set(veiculos.map((v) => v.patio.trim()))].sort(), [veiculos]);
  const situacoes = useMemo(() => [...new Set(veiculos.map((v) => v.descricao_situacao).filter((s): s is string => !!s))].sort(), [veiculos]);

  const classifMap = useMemo(() => {
    const contagem = contarPorModelo(veiculos);
    const m = new Map<string, ReturnType<typeof classificarVeiculo>>();
    for (const v of veiculos) {
      m.set(v.chassi, classificarVeiculo(v, {
        contagemPorModelo: contagem,
        cautelar: cautelares[v.chassi] ?? null,
      }));
    }
    return m;
  }, [veiculos, cautelares]);

  const diagnosticosPrioridade = useMemo(() => {
    if (!modoPrioridade) return null;
    const cods = new Set(modoPrioridade.codsLoja);
    const subset = veiculos.filter((v) => cods.has(v.cod_empresa));
    if (subset.length === 0) return new Map<string, DiagnosticoStatus>();

    const classesPorChassi = new Map<string, Classe>();
    for (const v of subset) {
      const c = classifMap.get(v.chassi)?.classe;
      if (c) classesPorChassi.set(v.chassi, c);
    }

    const fipeMap: Record<string, number> = {};
    if (fipeBatch?.items) {
      for (const [chassi, item] of Object.entries(fipeBatch.items)) {
        if (isFipeConfirmado(item)) fipeMap[chassi] = item.precoFipe;
      }
    }

    const medianas = calcularMedianasKm(veiculos, vendas);
    const result = computarDiagnosticoLista({
      veiculos: subset,
      classesPorChassi,
      fipeBatch: fipeMap,
      cautelaresPorChassi: cautelares,
      medianasKmPorChave: medianas,
    });

    const statusMap = new Map<string, DiagnosticoStatus>();
    for (const [chassi, r] of result) statusMap.set(chassi, r.status);
    return statusMap;
  }, [modoPrioridade, veiculos, vendas, classifMap, fipeBatch, cautelares]);

  const filteredExceptStatus = useMemo(() => {
    const anoRef = new Date().getFullYear();
    // Regra dos filtros: `passaFiltrosEstoque` (puro, compartilhado com o cérebro).
    const filtros = filtrosDaTela({
      filtroLoja, filtroMarca, filtroCor, filtroComb, filtroSituacao, filtroPatio,
      filtroClasse, filtroFipe, filtroCautelar, filtroFlag, filtroRepasse, filtroReservado, filtroConsignado,
      anoMin, anoMax, kmMin, kmMax, precoMin, precoMax, diasMin, diasMax,
      idadeMin, idadeMax, margemMin, margemMax, dataEntradaDe, dataEntradaAte, search,
    });
    const apoio: ApoioFiltrosEstoque = {
      anoRef,
      classificacao: (v) => classifMap.get(v.chassi),
      cautelares,
      flags,
      precoFipe: (chassi) => precoFipeConfiavel(fipeBatch, chassi),
    };

    // Mesma função dos relatórios salvos (src/lib/inventory/filtrar-estoque.ts).
    const preFiltro = modoPrioridade
      ? (v: VeiculoParsed) => {
          if (!modoPrioridade.codsLoja.includes(v.cod_empresa)) return false;
          const st = diagnosticosPrioridade?.get(v.chassi);
          return !!st && STATUS_ATENCAO_DIAG.has(st);
        }
      : undefined;
    return filtrarEstoque(veiculos, filtros, apoio, preFiltro);
  }, [veiculos, filtroLoja, filtroMarca, filtroCor, filtroComb, filtroSituacao, filtroPatio, filtroClasse, filtroFipe, filtroCautelar, filtroFlag, filtroRepasse, filtroReservado, filtroConsignado, classifMap, fipeBatch, cautelares, flags, anoMin, anoMax, kmMin, kmMax, precoMin, precoMax, diasMin, diasMax, idadeMin, idadeMax, margemMin, margemMax, dataEntradaDe, dataEntradaAte, search, modoPrioridade, diagnosticosPrioridade]);

  const filtered = useMemo(() => {
    return filteredExceptStatus.filter((v) => {
      if (statusFiltro === "real" && ehPreparacao(v)) return false;
      if (statusFiltro === "prep" && !ehPreparacao(v)) return false;
      return true;
    });
  }, [filteredExceptStatus, statusFiltro]);

  const kpis = useMemo(() => {
    let realQt = 0, prepQt = 0, realRs = 0, prepRs = 0;
    for (const v of filteredExceptStatus) {
      const custo = v.valor_aquisicao ?? 0;
      if (ehPreparacao(v)) {
        prepQt++;
        prepRs += custo;
      } else {
        realQt++;
        realRs += custo;
      }
    }
    return { realQt, prepQt, realRs, prepRs, totalQt: realQt + prepQt, totalRs: realRs + prepRs };
  }, [filteredExceptStatus]);

  // Faixa "Consignados" (065): só respeita o filtro de LOJA (não os demais), pra mostrar quantos
  // existem mesmo com "Sem consignados" ou outros filtros ligados. Custo = mesmo dos cards.
  const consignados = useMemo(
    () => resumirConsignados(veiculos, filtroLoja === "all" ? null : Number(filtroLoja)),
    [veiculos, filtroLoja],
  );

  const limparFiltros = () => {
    aplicarLimparFiltros({
      setStatusFiltro,
      setSearch,
      setFiltroLoja,
      setFiltroMarca,
      setFiltroCor,
      setFiltroComb,
      setFiltroSituacao,
      setFiltroPatio,
      setFiltroClasse,
      setFiltroFipe,
      setFiltroCautelar,
      setFiltroFlag,
      setFiltroRepasse,
      setFiltroReservado,
      setFiltroConsignado,
      setAnoMin,
      setAnoMax,
      setKmMin,
      setKmMax,
      setPrecoMin,
      setPrecoMax,
      setDiasMin,
      setDiasMax,
      setIdadeMin,
      setIdadeMax,
      setMargemMin,
      setMargemMax,
      setDataEntradaDe,
      setDataEntradaAte,
      fecharModoPrioridade,
    });
  };

  const [exportandoSelecao, setExportandoSelecao] = useState(false);
  const [exportandoConf, setExportandoConf] = useState(false);
  const [exportandoGerencial, setExportandoGerencial] = useState(false);

  const handleExportarConferencia = async (formato: "xlsx" | "pdf") => {
    if (exportandoConf || filtered.length === 0) return;
    setExportandoConf(true);
    try {
      const filtroLojaNome =
        filtroLoja === "all"
          ? "TODAS"
          : lojas[Number(filtroLoja)]?.nome?.trim() || `Loja ${filtroLoja}`;
      const veiculosComLoja = filtered.map((v) => ({
        ...v,
        empresa_nome: lojas[v.cod_empresa]?.nome?.trim() ?? "—",
      }));
      if (formato === "xlsx") {
        const { baixarConferenciaEstoque } = await import("@/lib/export/conferencia-estoque");
        await baixarConferenciaEstoque({
          veiculos: veiculosComLoja,
          filtroLoja: filtroLojaNome,
        });
        showSuccessToast(`conferencia-estoque-${todayISOLocal()}.xlsx baixada`);
      } else {
        const { baixarConferenciaEstoquePdf } = await import("@/lib/export/conferencia-estoque-pdf");
        await baixarConferenciaEstoquePdf({
          veiculos: veiculosComLoja,
          filtroLoja: filtroLojaNome,
        });
        showSuccessToast(`conferencia-estoque-${todayISOLocal()}.pdf baixado`);
      }
    } catch (err) {
      console.error("Falha ao gerar planilha de conferência:", err);
      showErrorToast(`Erro ao gerar conferência (${formato.toUpperCase()}). Tente novamente.`);
    } finally {
      setExportandoConf(false);
    }
  };

  const handleExportarGerencial = async (formato: "xlsx" | "pdf") => {
    if (exportandoGerencial || filtered.length === 0) return;
    setExportandoGerencial(true);
    try {
      const filtroLojaNome =
        filtroLoja === "all"
          ? "TODAS"
          : lojas[Number(filtroLoja)]?.nome?.trim() || `Loja ${filtroLoja}`;
      const veiculosComLoja = filtered.map((v) => ({
        ...v,
        empresa_nome: lojas[v.cod_empresa]?.nome?.trim() ?? null,
      }));
      if (formato === "xlsx") {
        const { baixarRelatorioGerencial } = await import("@/lib/export/relatorio-gerencial-estoque");
        await baixarRelatorioGerencial({
          veiculos: veiculosComLoja,
          filtroLoja: filtroLojaNome,
        });
        showSuccessToast(`relatorio-gerencial-estoque-${todayISOLocal()}.xlsx baixado`);
      } else {
        const { baixarRelatorioGerencialPdf } = await import("@/lib/export/relatorio-gerencial-estoque-pdf");
        await baixarRelatorioGerencialPdf({
          veiculos: veiculosComLoja,
          filtroLoja: filtroLojaNome,
        });
        showSuccessToast(`relatorio-gerencial-estoque-${todayISOLocal()}.pdf baixado`);
      }
    } catch (err) {
      console.error("Falha ao gerar relatório gerencial:", err);
      showErrorToast(`Erro ao gerar relatório gerencial (${formato.toUpperCase()}). Tente novamente.`);
    } finally {
      setExportandoGerencial(false);
    }
  };

  const exportarSelecionados = async (selecionados: VeiculoParsed[]) => {
    if (exportandoSelecao || selecionados.length === 0) return;
    setExportandoSelecao(true);
    try {
      const enriched = selecionados.map((v) => ({
        ...v,
        empresa_nome: lojas[v.cod_empresa]?.nome?.trim() ?? null,
      }));
      const { baixarRelatorioGerencial } = await import("@/lib/export/relatorio-gerencial-estoque");
      await baixarRelatorioGerencial({ veiculos: enriched, filtroLoja: "selecionados" });
      showSuccessToast(`✓ ${selecionados.length} carro${selecionados.length === 1 ? "" : ""} exportado${selecionados.length === 1 ? "" : ""}`);
    } catch (err) {
      console.error("Falha ao exportar selecionados:", err);
      showErrorToast("Erro ao gerar relatório dos selecionados. Tente novamente.");
    } finally {
      setExportandoSelecao(false);
    }
  };

  const copiarPlacas = async (selecionados: VeiculoParsed[]) => {
    const placas = selecionados.map((v) => v.placa).filter((p): p is string => !!p);
    if (placas.length === 0) {
      showErrorToast("Nenhuma placa válida nos selecionados");
      return;
    }
    try {
      await navigator.clipboard.writeText(placas.join("\n"));
      showSuccessToast(`✓ ${placas.length} placa${placas.length === 1 ? "" : "s"} copiada${placas.length === 1 ? "" : "s"}`);
    } catch {
      showErrorToast("Falha ao copiar — permissão de clipboard negada");
    }
  };

  const filtrosEssenciaisAtivos = [
    statusFiltro !== "all",
    !!search,
    filtroLoja !== "all",
    filtroMarca !== "all",
    filtroSituacao !== "all",
    filtroConsignado !== "all",
    modoPrioridade !== null,
  ].filter(Boolean).length;

  const filtrosAvancadosAtivos = [
    filtroCor !== "all",
    filtroComb !== "all",
    filtroPatio !== "all",
    filtroClasse !== "all",
    filtroFipe !== "all",
    filtroCautelar !== "all",
    filtroFlag !== "all",
    filtroRepasse !== "all",
    filtroReservado !== "all",
    !!anoMin, !!anoMax, !!kmMin, !!kmMax, !!precoMin, !!precoMax, !!diasMin, !!diasMax,
    !!idadeMin, !!idadeMax, !!margemMin, !!margemMax,
    !!dataEntradaDe, !!dataEntradaAte,
  ].filter(Boolean).length;

  const filtrosAtivos = filtrosEssenciaisAtivos + filtrosAvancadosAtivos;

  return {
    isHydrated,
    veiculos,
    vendas,
    lojas,
    statusFiltro,
    setStatusFiltro,
    search,
    setSearch,
    filtroLoja,
    setFiltroLoja,
    filtroMarca,
    setFiltroMarca,
    filtroCor,
    setFiltroCor,
    filtroComb,
    setFiltroComb,
    filtroSituacao,
    setFiltroSituacao,
    filtroPatio,
    setFiltroPatio,
    filtroClasse,
    setFiltroClasse,
    filtroFipe,
    setFiltroFipe,
    filtroCautelar,
    setFiltroCautelar,
    filtroFlag,
    setFiltroFlag,
    filtroRepasse,
    setFiltroRepasse,
    filtroReservado,
    setFiltroReservado,
    filtroConsignado,
    setFiltroConsignado,
    consignados,
    idadeMin,
    setIdadeMin,
    idadeMax,
    setIdadeMax,
    margemMin,
    setMargemMin,
    margemMax,
    setMargemMax,
    dataEntradaDe,
    setDataEntradaDe,
    dataEntradaAte,
    setDataEntradaAte,
    avancadoOpen,
    setAvancadoOpen,
    anoMin,
    setAnoMin,
    anoMax,
    setAnoMax,
    kmMin,
    setKmMin,
    kmMax,
    setKmMax,
    precoMin,
    setPrecoMin,
    precoMax,
    setPrecoMax,
    diasMin,
    setDiasMin,
    diasMax,
    setDiasMax,
    sorting,
    setSorting,
    rowSelection,
    setRowSelection,
    lojasCods,
    marcas,
    cores,
    combs,
    patios,
    situacoes,
    classifMap,
    cautelares,
    flags,
    fipeBatch,
    chassisEmRepasse,
    marcarChassiEmRepasse,
    refreshChassisEmRepasse,
    modoPrioridade,
    fecharModoPrioridade,
    diagnosticosPrioridade,
    filtered,
    kpis,
    limparFiltros,
    exportandoConf,
    exportandoGerencial,
    exportandoSelecao,
    handleExportarConferencia,
    handleExportarGerencial,
    exportarSelecionados,
    copiarPlacas,
    filtrosEssenciaisAtivos,
    filtrosAvancadosAtivos,
    filtrosAtivos,
  };
}
