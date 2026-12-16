"use client";
/* eslint-disable react-hooks/set-state-in-effect --
 * Carga inicial async via Supabase. É o mesmo padrão do AppShell/PrecificacaoBlock/
 * VeiculoDetalhe: o effect dispara fetch e o estado é setado quando a Promise resolve.
 * A regra é conservadora demais pra esse uso.
 */

/**
 * Lista de repasses (carros marcados pra subir / já subidos).
 *
 * Fluxo:
 *   1. Filtra por status / período / loja
 *   2. Seleciona linhas (ou todas via checkbox header)
 *   3. Exporta XLSX (todos filtrados ou só selecionados) → preenche IPVA/Doc/
 *      Cautelar/Observação no Excel
 *   4. Sobe no Auto Avaliar (fora do sistema)
 *   5. Marca como "subido" pra registrar histórico
 *
 * KPIs mínimos: X marcados, Y subidos, Z capital travado nos marcados.
 * Sem detalhes de margem/venda — quem cuida disso é o Auto Avaliar.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Download,
  Loader2,
  Plus,
  TruckIcon,
  Wallet,
  Filter,
  FilterX,
  CheckCircle2,
  XCircle,
  TrendingUp,
  Percent,
  RotateCcw,
  Trash2,
  FileText,
  Search,
  Users,
  BarChart3,
  Calculator,
  Flag,
} from "lucide-react";
import {
  deleteRepasse,
  deleteRepasses,
  limparSinalSumido,
  listGastosPorRepasse,
  listRepasses,
  marcarComoSubido,
  marcarComoVendido,
  marcarComoNaoVendido,
  reverterParaSubido,
  marcarVariosComoSubido,
  updateRepasseCampos,
  type MarcarVendidoInput,
  type RepasseCamposManuaisPatch,
} from "@/lib/repasses/queries";
import { contarInteressesPorRepasse } from "@/lib/leads/interesses";
import {
  aguardandoConferencia,
  foiSinalizadoSumido,
  separarLoteParaRemocao,
} from "@/lib/repasses/sumido";
import { calcularMargemVenda, classificarMargemVenda } from "@/lib/repasses/margem-venda";
import {
  COR_MARGEM_LABEL,
  calcularCustoReal,
  calcularMargemValor,
  type CorMargem,
} from "@/lib/repasses/margem-repasse";
import type {
  CautelarStatus,
  DocStatus,
  IpvaResponsavel,
  IpvaStatus,
  Repasse,
  RepasseStatus,
} from "@/lib/repasses/types";
import {
  CAUTELAR_LABEL,
  CAUTELAR_VALUES,
  DOC_LABEL,
  DOC_VALUES,
  IPVA_LABEL,
  IPVA_RESPONSAVEL_LABEL,
  IPVA_RESPONSAVEL_VALUES,
  IPVA_VALUES,
  STATUS_BADGE_CURTO,
  STATUS_LABEL,
} from "@/lib/repasses/types";
import { useChassisEmRepasse } from "@/lib/repasses/useChassisEmRepasse";
import { usePersistedState } from "@/lib/hooks/usePersistedState";
import { useInventory, nomeOuCodigo } from "@/lib/store/inventory";
import { estaReservado } from "@/lib/inventory/reservado";
import { cn, formatBRL, formatBRLCents, formatInt, formatDecimal } from "@/lib/utils";
import { parseValorBR } from "@/lib/utils/parse-br";
import { hojeLocal } from "@/lib/utils/data-local";
import { placaCasa } from "@/lib/utils/placa";
import {
  calcularValorPraSubir,
  resumirMargemReal,
  type ResumoMargemReal,
} from "@/lib/repasses/kpis";
import { calcularBonus } from "@/lib/repasses/bonus";
import { showErrorToast, showSuccessToast } from "@/components/ui/Toast";
import { MarcarRepasseModal } from "./MarcarRepasseModal";
import { MarcarVendidoModal } from "./MarcarVendidoModal";
import { MarcarNaoVendidoModal } from "./MarcarNaoVendidoModal";
import { EscolherVeiculoModal } from "./EscolherVeiculoModal";
import { AnuncioModal } from "./AnuncioModal";
import type { VeiculoParsed } from "@/lib/parsers/nbs-xlsx";

type StatusFiltro = "marcado" | "subido" | "vendido" | "nao_vendido" | "todos";

/**
 * Gastos de um repasse. `null` quando o mapa inteiro é null (a query falhou) —
 * distinto de `[]`, que é "carregou e o carro não tem gasto nenhum".
 */
function gastosDo(mapa: Map<number, number[]> | null, id: number): number[] | null {
  return mapa == null ? null : (mapa.get(id) ?? []);
}

/**
 * Tom do KPI "Margem real". Sem número confiável → neutro (nunca verde em cima
 * de R$ 0,00, que lê como "não deu lucro"). Prejuízo → vermelho mesmo no estado
 * parcial: perda é fato, e o "parcial —" do hint já avisa que a soma é do
 * subconjunto. Parcial no positivo → âmbar, porque o total tende a subir.
 */
function tomMargemReal(r: ResumoMargemReal): "neutro" | "good" | "warn" | "bad" {
  if (r.total == null) return "neutro";
  if (r.total < 0) return "bad";
  return r.estado === "parcial" ? "warn" : "good";
}

const STATUS_FILTROS: ReadonlyArray<{ value: StatusFiltro; label: string }> = [
  { value: "marcado", label: "Marcados" },
  { value: "subido", label: "Publicados no Auto Avaliar" },
  { value: "vendido", label: "Vendidos" },
  { value: "nao_vendido", label: "Não vendidos" },
  { value: "todos", label: "Todos" },
];

export function RepassesLista() {
  const { lojas, veiculos } = useInventory();
  // Map chassi → dias_patio ATUAL do estoque (não snapshot da marcação).
  // Marcos espera ver dias de pátio reais — quanto tempo o carro está parado.
  const diasPatioPorChassi = useMemo(() => {
    const m = new Map<string, number | null>();
    for (const v of veiculos) m.set(v.chassi, v.dias_patio);
    return m;
  }, [veiculos]);
  // Map chassi → reservado ATUAL do estoque (cod_proposta != null). Igual ao
  // diasPatioPorChassi: status vem do estoque vivo, não do snapshot do repasse —
  // a reserva muda com o tempo. Aviso pra Marcos não subir no Auto Avaliar.
  const reservadoPorChassi = useMemo(() => {
    const m = new Map<string, boolean>();
    for (const v of veiculos) m.set(v.chassi, estaReservado(v));
    return m;
  }, [veiculos]);
  const { removerLocalmente: removerChassiEmRepasse } = useChassisEmRepasse();
  const [repasses, setRepasses] = useState<Repasse[]>([]);
  // Map repasse_id → qtd de interessados (badge "Interessados (N)"). Carregado
  // em paralelo; falha aqui não derruba a lista de repasses.
  const [interessadosPorRepasse, setInteressadosPorRepasse] = useState<Map<number, number>>(
    new Map(),
  );
  // Map repasse_id → valores de repasse_gastos. Junto com valor_compra_repasse
  // forma o custo_real da REGRA DE OURO (margem-repasse.ts).
  //
  // `null` = a query FALHOU (não é "nenhum gasto"). O tipo nullable é proposital:
  // sem o Σ gastos o custo_real sai menor do que é e a margem sairia
  // SUPERESTIMADA. Deixar um Map vazio nesse caso produziria número otimista
  // pintado de verde — o null obriga cada consumidor a tratar "indisponível".
  const [gastosPorRepasse, setGastosPorRepasse] = useState<Map<number, number[]> | null>(new Map());
  const [carregando, setCarregando] = useState(true);
  const [statusFiltro, setStatusFiltro] = usePersistedState<StatusFiltro>(
    "repasses:status:v3",
    "subido",
  );
  // Período persistido (consistente com statusFiltro e lojaFiltro).
  const [periodoIni, setPeriodoIni] = usePersistedState<string>("repasses:periodoIni", "");
  const [periodoFim, setPeriodoFim] = usePersistedState<string>("repasses:periodoFim", "");
  const [lojaFiltro, setLojaFiltro] = usePersistedState<string>("repasses:loja", "all");
  // Busca por placa — não persiste (filtro efêmero). Normalização tolerante a
  // hífen/espaço/case fica no helper puro placaCasa.
  const [buscaPlaca, setBuscaPlaca] = useState("");
  // "Ver só os Sumidos" — atalho da conferência; não persiste (efêmero como a busca).
  const [soSumidos, setSoSumidos] = useState(false);
  const [selecionados, setSelecionados] = useState<Set<number>>(new Set());
  const [escolherVeiculo, setEscolherVeiculo] = useState(false);
  const [veiculoSelecionado, setVeiculoSelecionado] = useState<VeiculoParsed | null>(null);
  const [anuncioRepasse, setAnuncioRepasse] = useState<Repasse | null>(null);
  const [vendidoRepasse, setVendidoRepasse] = useState<Repasse | null>(null);
  const [naoVendidoRepasse, setNaoVendidoRepasse] = useState<Repasse | null>(null);
  const [exportando, setExportando] = useState(false);
  const [processando, setProcessando] = useState(false);

  async function recarregar() {
    // Contagem de interessados — independente da lista: sai junto, em paralelo.
    // Falha não bloqueia a lista (null = badge fica como está).
    const interessesP = contarInteressesPorRepasse().then((v) => v, () => null);
    try {
      const lista = await listRepasses();
      setRepasses(lista);
      // Gastos alimentam o custo_real da margem — só faz sentido depois da lista.
      try {
        setGastosPorRepasse(await listGastosPorRepasse(lista.map((r) => r.id)));
      } catch (err) {
        // NÃO é silencioso de propósito: sem o Σ gastos a margem sairia maior do
        // que é. Marca indisponível (traço + neutro em toda a tela) e avisa —
        // número financeiro errado em silêncio é pior que número ausente.
        setGastosPorRepasse(null);
        const msg = err instanceof Error ? err.message : String(err);
        showErrorToast(`Erro ao carregar gastos dos repasses — margens indisponíveis: ${msg}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showErrorToast(`Erro ao carregar repasses: ${msg}`);
    } finally {
      setCarregando(false);
    }
    const interesses = await interessesP;
    if (interesses) setInteressadosPorRepasse(interesses);
  }

  useEffect(() => {
    void recarregar();
  }, []);

  const filtrados = useMemo(() => {
    return repasses.filter((r) => {
      // Na conferência de Sumidos o status não filtra: Sumido pode estar
      // "subido" ou "marcado" (a reconciliação da 045 rebaixa para "marcado").
      if (soSumidos) {
        if (!aguardandoConferencia(r)) return false;
      } else if (statusFiltro !== "todos" && r.status !== statusFiltro) return false;
      if (lojaFiltro !== "all" && String(r.loja_origem ?? "") !== lojaFiltro) return false;
      if (buscaPlaca.trim() !== "") {
        // Acha por placa (normaliza hífen) OU por nome do modelo (contém o termo).
        const termo = buscaPlaca.trim().toLowerCase();
        if (!placaCasa(r.placa, buscaPlaca) && !r.modelo.toLowerCase().includes(termo)) return false;
      }
      // Período aplica sobre data_marcado (ou data_subido se status='subido')
      const ref = r.status === "subido" ? r.data_subido : r.data_marcado;
      if (periodoIni && ref && ref < periodoIni) return false;
      if (periodoFim && ref && ref > periodoFim) return false;
      return true;
    });
  }, [repasses, statusFiltro, lojaFiltro, periodoIni, periodoFim, buscaPlaca, soSumidos]);

  const sumidosPendentes = useMemo(
    () => repasses.filter(aguardandoConferencia).length,
    [repasses],
  );

  const kpis = useMemo(() => {
    const marcados = repasses.filter((r) => r.status === "marcado");
    const subidos = repasses.filter((r) => r.status === "subido").length;
    let capitalTravado = 0;
    for (const r of marcados) {
      if (r.preco_atual != null) capitalTravado += r.preco_atual;
    }
    const valorPraSubir = calcularValorPraSubir(repasses);

    // Desfecho da venda.
    const vendidos = repasses.filter((r) => r.status === "vendido");
    const naoVendidos = repasses.filter((r) => r.status === "nao_vendido").length;
    let somaVendido = 0;
    // Uma entrada por vendido: número = margem computável, null = sem
    // valor_compra_repasse. Os nulos NÃO entram na soma — cair pra
    // valor_aquisicao (custo de varejo) subestimaria a margem.
    const margens: Array<number | null> = [];
    for (const r of vendidos) {
      if (r.valor_vendido != null) somaVendido += r.valor_vendido;
      const gastos = gastosDo(gastosPorRepasse, r.id);
      margens.push(gastos == null ? null : calcularMargemVenda(r, gastos));
    }
    const margem = resumirMargemReal(margens, gastosPorRepasse != null);
    // Conversão = vendidos ÷ (vendidos + não vendidos) — só dos que tiveram
    // desfecho. Sem desfecho → null (UI mostra "—").
    const comDesfecho = vendidos.length + naoVendidos;
    const conversao = comDesfecho > 0 ? (vendidos.length / comDesfecho) * 100 : null;

    return {
      marcados: marcados.length,
      subidos,
      capitalTravado,
      valorPraSubir,
      vendidos: vendidos.length,
      naoVendidos,
      somaVendido,
      margem,
      conversao,
    };
  }, [repasses, gastosPorRepasse]);

  const lojaOpcoes = useMemo(() => {
    const set = new Set<number>();
    for (const r of repasses) if (r.loja_origem != null) set.add(r.loja_origem);
    return [...set].sort((a, b) => a - b);
  }, [repasses]);

  const filtrosAtivos =
    (statusFiltro !== "subido" ? 1 : 0) +
    (lojaFiltro !== "all" ? 1 : 0) +
    (periodoIni ? 1 : 0) +
    (periodoFim ? 1 : 0) +
    (buscaPlaca.trim() !== "" ? 1 : 0) +
    (soSumidos ? 1 : 0);

  function limparFiltrosRepasses() {
    if (filtrosAtivos === 0) return;
    setSoSumidos(false);
    setStatusFiltro("subido");
    setLojaFiltro("all");
    setPeriodoIni("");
    setPeriodoFim("");
    setBuscaPlaca("");
    showSuccessToast("Filtros limpos");
  }

  const selecionadosArr = useMemo(
    () => filtrados.filter((r) => selecionados.has(r.id)),
    [filtrados, selecionados],
  );

  function toggleTodos() {
    if (selecionadosArr.length === filtrados.length && filtrados.length > 0) {
      setSelecionados(new Set());
    } else {
      setSelecionados(new Set(filtrados.map((r) => r.id)));
    }
  }

  function toggleUm(id: number) {
    setSelecionados((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleMarcarSubido(id: number) {
    if (processando) return;
    setProcessando(true);
    try {
      const atualizado = await marcarComoSubido(id);
      setRepasses((prev) => prev.map((r) => (r.id === id ? atualizado : r)));
      showSuccessToast("Marcado como publicado no Auto Avaliar.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showErrorToast(msg);
    } finally {
      setProcessando(false);
    }
  }

  async function handleMarcarVendido(id: number, input: MarcarVendidoInput) {
    const anterior = repasses.find((r) => r.id === id);
    if (!anterior) return;
    // Patch otimista: aplica desfecho previsto.
    setRepasses((prev) =>
      prev.map((r) =>
        r.id === id
          ? {
              ...r,
              status: "vendido",
              valor_vendido: input.valor_vendido,
              data_vendido: input.data_vendido ?? r.data_vendido,
              comprador: input.comprador ?? null,
            }
          : r,
      ),
    );
    try {
      const atualizado = await marcarComoVendido(id, input);
      setRepasses((prev) => prev.map((r) => (r.id === id ? atualizado : r)));
      setVendidoRepasse(null);
      showSuccessToast("Venda registrada.");
    } catch (err) {
      setRepasses((prev) => prev.map((r) => (r.id === id ? anterior : r)));
      const msg = err instanceof Error ? err.message : String(err);
      showErrorToast(msg);
    }
  }

  async function handleMarcarNaoVendido(id: number, motivo: string | null) {
    const anterior = repasses.find((r) => r.id === id);
    if (!anterior) return;
    setRepasses((prev) =>
      prev.map((r) => (r.id === id ? { ...r, status: "nao_vendido" } : r)),
    );
    try {
      const atualizado = await marcarComoNaoVendido(id, { motivo });
      setRepasses((prev) => prev.map((r) => (r.id === id ? atualizado : r)));
      setNaoVendidoRepasse(null);
      showSuccessToast("Marcado como não vendido.");
    } catch (err) {
      setRepasses((prev) => prev.map((r) => (r.id === id ? anterior : r)));
      const msg = err instanceof Error ? err.message : String(err);
      showErrorToast(msg);
    }
  }

  async function handleReverterSubido(id: number) {
    const anterior = repasses.find((r) => r.id === id);
    if (!anterior) return;
    setRepasses((prev) =>
      prev.map((r) =>
        r.id === id
          ? { ...r, status: "subido", valor_vendido: null, data_vendido: null, comprador: null }
          : r,
      ),
    );
    try {
      const atualizado = await reverterParaSubido(id);
      setRepasses((prev) => prev.map((r) => (r.id === id ? atualizado : r)));
      showSuccessToast("Repasse reaberto.");
    } catch (err) {
      setRepasses((prev) => prev.map((r) => (r.id === id ? anterior : r)));
      const msg = err instanceof Error ? err.message : String(err);
      showErrorToast(msg);
    }
  }

  async function handleMarcarSubidoBulk() {
    if (processando || selecionadosArr.length === 0) return;
    const marcaveis = selecionadosArr.filter((r) => r.status === "marcado");
    if (marcaveis.length === 0) {
      showErrorToast("Nenhum dos selecionados está com status 'marcado'.");
      return;
    }
    setProcessando(true);
    try {
      const n = await marcarVariosComoSubido(marcaveis.map((r) => r.id));
      showSuccessToast(`${n} carro${n === 1 ? "" : "s"} marcado${n === 1 ? "" : "s"} como publicado${n === 1 ? "" : "s"} no Auto Avaliar.`);
      await recarregar();
      setSelecionados(new Set());
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showErrorToast(msg);
    } finally {
      setProcessando(false);
    }
  }

  async function handleRemover(id: number) {
    if (processando) return;
    // Captura chassi ANTES do delete pra propagar no map global de
    // chassis em repasse (estoque atualiza sem reload).
    const alvo = repasses.find((r) => r.id === id);
    // Remoção unitária, com confirmação, é o único caminho que apaga um Sumido
    // (ADR 0001). A confirmação diz o que vai junto.
    const pergunta =
      alvo && foiSinalizadoSumido(alvo)
        ? `${alvo.placa} é um Sumido. Remover apaga o repasse junto com gastos, documentos, fotos e interessados, e não tem desfazer. Se ele vendeu, use "Vendido". Remover mesmo assim?`
        : "Remover esse carro da lista de repasses?";
    if (!window.confirm(pergunta)) return;
    setProcessando(true);
    try {
      await deleteRepasse(id);
      if (alvo) removerChassiEmRepasse(alvo.chassi);
      setRepasses((prev) => prev.filter((r) => r.id !== id));
      setSelecionados((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      showSuccessToast("Removido.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showErrorToast(msg);
    } finally {
      setProcessando(false);
    }
  }

  async function handleRemoverBulk() {
    if (processando || selecionadosArr.length === 0) return;
    // Sumido nunca sai em lote (GLOSSARY.md, ADR 0001). Recusa o lote inteiro em
    // vez de tirar em silêncio: quem selecionou precisa ver o porquê.
    const { sumidos } = separarLoteParaRemocao(selecionadosArr);
    if (sumidos.length > 0) {
      showErrorToast(
        `A seleção tem ${sumidos.length} Sumido${sumidos.length === 1 ? "" : "s"} (${sumidos
          .map((r) => r.placa)
          .join(", ")}). Sumido só sai pela remoção unitária (ícone da linha) ou depois de marcado como Conferido. Tire-os da seleção para remover os outros.`,
      );
      return;
    }
    if (!window.confirm(`Remover ${selecionadosArr.length} carro(s) da lista?`)) return;
    setProcessando(true);
    try {
      const ids = selecionadosArr.map((r) => r.id);
      // Só tira do mapa global quem o banco apagou de fato: deleteRepasses
      // pula Sumido (sinalizado entre a seleção e o clique) e linha barrada por RLS.
      const apagados = new Set(await deleteRepasses(ids));
      for (const r of selecionadosArr) if (apagados.has(r.id)) removerChassiEmRepasse(r.chassi);
      const n = apagados.size;
      const sobraram = ids.length - n;
      if (n > 0) showSuccessToast(`${n} removido${n === 1 ? "" : "s"}.`);
      if (sobraram > 0) {
        showErrorToast(
          `${sobraram} não ${sobraram === 1 ? "foi removido" : "foram removidos"} (Sumido ou sem permissão).`,
        );
      }
      await recarregar();
      setSelecionados(new Set());
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showErrorToast(msg);
    } finally {
      setProcessando(false);
    }
  }

  /** "Conferido": tira o sinal de Sumido. Não muda status nem apaga nada. */
  async function handleConferirSumido(id: number) {
    if (processando) return;
    setProcessando(true);
    try {
      await limparSinalSumido(id);
      setRepasses((prev) => prev.map((r) => (r.id === id ? { ...r, sumido_em: null } : r)));
      showSuccessToast("Sumido conferido.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showErrorToast(msg);
    } finally {
      setProcessando(false);
    }
  }

  /**
   * Patch otimista nos campos manuais. Atualiza UI imediatamente; salva em
   * background. Se Supabase reclamar (CHECK fail, network) reverte o estado.
   *
   * Não aciona spinner global `processando` — edição inline precisa fluir
   * sem bloquear o resto da tela.
   */
  const handlePatchCampos = useCallback(
    async (id: number, patch: RepasseCamposManuaisPatch) => {
      // Snapshot pra rollback.
      const anterior = repasses.find((r) => r.id === id);
      if (!anterior) return;

      // Aplica otimista no estado local.
      setRepasses((prev) =>
        prev.map((r) =>
          r.id === id
            ? {
                ...r,
                ...("ipva_status" in patch ? { ipva_status: patch.ipva_status ?? null } : {}),
                ...("ipva_responsavel" in patch
                  ? { ipva_responsavel: patch.ipva_responsavel ?? null }
                  : {}),
                ...("documentacao_status" in patch
                  ? { documentacao_status: patch.documentacao_status ?? null }
                  : {}),
                ...("cautelar_status_manual" in patch
                  ? { cautelar_status_manual: patch.cautelar_status_manual ?? null }
                  : {}),
                ...("valor_subir" in patch ? { valor_subir: patch.valor_subir ?? null } : {}),
                ...("observacoes" in patch ? { observacoes: patch.observacoes ?? null } : {}),
              }
            : r,
        ),
      );

      try {
        const atualizado = await updateRepasseCampos(id, patch);
        // Substitui pelo retorno autoritativo do banco (ex.: trim de string vazia).
        setRepasses((prev) => prev.map((r) => (r.id === id ? atualizado : r)));
      } catch (err) {
        // Rollback: volta ao estado anterior.
        setRepasses((prev) => prev.map((r) => (r.id === id ? anterior : r)));
        const msg = err instanceof Error ? err.message : String(err);
        showErrorToast(`Erro ao salvar: ${msg}`);
      }
    },
    [repasses],
  );

  async function exportarLista(lista: ReadonlyArray<Repasse>) {
    if (exportando || lista.length === 0) return;
    setExportando(true);
    try {
      const { gerarRelatorioRepasseProfissional } = await import("@/lib/export/relatorio-repasse-xlsx");
      const buf = await gerarRelatorioRepasseProfissional(lista, diasPatioPorChassi);
      const blob = new Blob([new Uint8Array(buf)], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      // Data local: o arquivo leva o dia do usuário, não o dia UTC.
      const hoje = hojeLocal();
      a.href = url;
      a.download = `navesa-repasses-${hoje}.xlsx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showSuccessToast(`${lista.length} carro(s) exportado(s).`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showErrorToast(`Erro ao gerar XLSX: ${msg}`);
    } finally {
      setExportando(false);
    }
  }

  if (carregando) {
    return (
      <div className="flex items-center gap-2 text-sm text-[var(--text-muted)]">
        <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> Carregando repasses…
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* KPIs */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi
          icon={<TruckIcon className="h-4 w-4" />}
          label="Marcados pra subir"
          value={String(kpis.marcados)}
          tone="warn"
        />
        <Kpi
          icon={<CheckCircle2 className="h-4 w-4" />}
          label="Publicados no Auto Avaliar (aguardando desfecho)"
          value={String(kpis.subidos)}
          tone="good"
        />
        <Kpi
          icon={<Wallet className="h-4 w-4" />}
          label="Capital travado (marcados)"
          value={formatBRL(kpis.capitalTravado)}
          tone="info"
        />
        <Kpi
          icon={<Wallet className="h-4 w-4" />}
          label="Valor pra subir"
          value={formatBRLCents(kpis.valorPraSubir.total)}
          hint={`${kpis.valorPraSubir.comValor} de ${kpis.valorPraSubir.totalSubidos} com valor`}
          tone="info"
        />
        <Kpi
          icon={<CheckCircle2 className="h-4 w-4" />}
          label="Vendidos"
          value={String(kpis.vendidos)}
          hint={formatBRL(kpis.somaVendido)}
          tone="good"
        />
        <Kpi
          icon={<TrendingUp className="h-4 w-4" />}
          label="Margem do repasse"
          value={kpis.margem.total == null ? "—" : formatBRL(kpis.margem.total)}
          hint={kpis.margem.hint}
          tone={tomMargemReal(kpis.margem)}
        />
        <Kpi
          icon={<Percent className="h-4 w-4" />}
          label="Conversão"
          value={kpis.conversao == null ? "—" : `${formatDecimal(kpis.conversao, 0)}%`}
          hint={
            kpis.conversao == null
              ? "sem desfecho ainda"
              : `${kpis.vendidos} de ${kpis.vendidos + kpis.naoVendidos}`
          }
          tone="info"
        />
        <Kpi
          icon={<XCircle className="h-4 w-4" />}
          label="Não vendidos"
          value={String(kpis.naoVendidos)}
          tone="bad"
        />
      </div>

      {/* Filtros + ações topo */}
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-[var(--border-soft)] bg-[var(--bg-surface)] p-4">
        <div className="inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
          <Filter className="h-3 w-3" /> Filtros:
        </div>

        <div className="flex flex-wrap gap-1.5">
          {STATUS_FILTROS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setStatusFiltro(opt.value)}
              // Em "Ver só os Sumidos" o status não filtra (ver `filtrados`).
              disabled={soSumidos}
              title={soSumidos ? "Desligue \"Ver só os Sumidos\" para filtrar por status" : undefined}
              className={cn(
                "rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-50",
                statusFiltro === opt.value
                  ? "border-[var(--brand-600)] bg-[var(--brand-50)] text-[var(--brand-900)] dark:bg-[var(--brand-900)]/30 dark:text-[var(--brand-100)]"
                  : "border-[var(--border-base)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:bg-[var(--bg-muted)]",
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <label className="relative inline-flex items-center">
          <Search className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-[var(--text-muted)]" />
          <input
            type="text"
            value={buscaPlaca}
            onChange={(e) => setBuscaPlaca(e.target.value)}
            placeholder="Buscar placa ou modelo…"
            aria-label="Buscar por placa"
            className="w-40 rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] py-1 pl-7 pr-2 text-xs focus:border-[var(--brand-500)] focus:outline-none"
          />
        </label>

        <label className="inline-flex items-center gap-1.5 text-xs">
          <span className="text-[var(--text-muted)]">De:</span>
          <input
            type="date"
            value={periodoIni}
            onChange={(e) => setPeriodoIni(e.target.value)}
            className="rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-2 py-1 text-xs"
          />
        </label>
        <label className="inline-flex items-center gap-1.5 text-xs">
          <span className="text-[var(--text-muted)]">Até:</span>
          <input
            type="date"
            value={periodoFim}
            onChange={(e) => setPeriodoFim(e.target.value)}
            className="rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-2 py-1 text-xs"
          />
        </label>

        {lojaOpcoes.length > 0 && (
          <label className="inline-flex items-center gap-1.5 text-xs">
            <span className="text-[var(--text-muted)]">Loja:</span>
            <select
              value={lojaFiltro}
              onChange={(e) => setLojaFiltro(e.target.value)}
              className="rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-2 py-1 text-xs"
            >
              <option value="all">Todas</option>
              {lojaOpcoes.map((cod) => (
                <option key={cod} value={String(cod)}>
                  {nomeOuCodigo(lojas, cod)}
                </option>
              ))}
            </select>
          </label>
        )}

        <button
          type="button"
          onClick={limparFiltrosRepasses}
          disabled={filtrosAtivos === 0}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition",
            filtrosAtivos > 0
              ? "border-red-300 bg-red-50 text-red-800 hover:bg-red-100 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
              : "cursor-not-allowed border-[var(--border-soft)] bg-[var(--bg-surface)] text-[var(--text-subtle)] opacity-60",
          )}
          title={filtrosAtivos > 0 ? `Limpar ${filtrosAtivos} filtro${filtrosAtivos === 1 ? "" : "s"} ativo${filtrosAtivos === 1 ? "" : "s"}` : "Nenhum filtro ativo"}
          aria-label="Limpar todos os filtros"
        >
          <FilterX className="h-3 w-3" />
          Limpar filtros
          {filtrosAtivos > 0 && (
            <span className="rounded-full bg-red-600 px-1.5 py-0.5 text-[11px] font-bold text-white">
              {filtrosAtivos}
            </span>
          )}
        </button>

        <div className="ml-auto flex items-center gap-2">
          <Link
            href="/repasses/anuncio"
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--brand-300)] bg-[var(--brand-50)] px-3 py-1.5 text-xs font-medium text-[var(--brand-800)] hover:bg-[var(--brand-100)] dark:border-[var(--brand-800)] dark:bg-[var(--brand-900)]/20 dark:text-[var(--brand-200)]"
          >
            <BarChart3 className="h-3.5 w-3.5" /> Carros em anúncio (inteligência)
          </Link>
          <button
            type="button"
            onClick={() => exportarLista(filtrados)}
            disabled={exportando || filtrados.length === 0}
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-body)] hover:bg-[var(--bg-muted)] disabled:opacity-50"
          >
            {exportando ? <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" /> : <Download className="h-3.5 w-3.5" />}
            Exportar XLSX (todos os filtrados)
          </button>
          <button
            type="button"
            onClick={() => setEscolherVeiculo(true)}
            className="inline-flex items-center gap-1.5 rounded-md bg-[var(--brand-700)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--brand-800)]"
          >
            <Plus className="h-3.5 w-3.5" /> Marcar carro pra subir
          </button>
        </div>
      </div>

      {/* Toolbar bulk (aparece com seleção) */}
      {selecionadosArr.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--brand-500)] bg-[var(--brand-50)] px-4 py-2 text-xs dark:bg-[var(--brand-900)]/20">
          <span className="font-semibold text-[var(--brand-900)] dark:text-[var(--brand-100)]">
            {selecionadosArr.length} selecionado{selecionadosArr.length === 1 ? "" : "s"}
          </span>
          <button
            type="button"
            onClick={handleMarcarSubidoBulk}
            disabled={processando}
            className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
          >
            <CheckCircle2 className="h-3 w-3" /> Marcar {selecionadosArr.length} como publicado(s) no Auto Avaliar
          </button>
          <button
            type="button"
            onClick={() => exportarLista(selecionadosArr)}
            disabled={exportando}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs hover:bg-[var(--bg-muted)] disabled:opacity-50"
          >
            <Download className="h-3 w-3" /> Exportar XLSX dos selecionados
          </button>
          <button
            type="button"
            onClick={handleRemoverBulk}
            disabled={processando}
            className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-800 hover:bg-red-100 disabled:opacity-50 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
          >
            <Trash2 className="h-3 w-3" /> Remover {selecionadosArr.length}
          </button>
          <button
            type="button"
            onClick={() => setSelecionados(new Set())}
            className="ml-auto text-xs text-[var(--text-muted)] hover:text-[var(--text-strong)]"
          >
            Limpar seleção
          </button>
        </div>
      )}

      {/* Conferência de Sumidos: aparece só quando há algum aguardando. */}
      {(sumidosPendentes > 0 || soSumidos) && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-orange-300 bg-orange-50 px-4 py-2 text-xs text-orange-900 dark:border-orange-900 dark:bg-orange-950/30 dark:text-orange-200">
          <Flag className="h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 flex-1">
            <strong>
              {formatInt(sumidosPendentes)} Sumido{sumidosPendentes === 1 ? "" : "s"} aguardando
              conferência
            </strong>{" "}
            — estavam Publicados no Auto Avaliar e saíram do arquivo sem registro de venda. Nada foi
            apagado: confira cada um e resolva pela linha do carro. Se ele continua anunciado,
            clique em Conferido.
          </span>
          <button
            type="button"
            onClick={() => setSoSumidos((v) => !v)}
            aria-pressed={soSumidos}
            className="inline-flex items-center gap-1 rounded-md border border-orange-400 bg-[var(--bg-surface)] px-2.5 py-1 font-medium hover:bg-orange-100 dark:hover:bg-orange-900/40"
          >
            {soSumidos ? "Ver todos" : "Ver só os Sumidos"}
          </button>
        </div>
      )}

      {/* Tabela */}
      {filtrados.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[var(--border-base)] bg-[var(--bg-surface)] p-12 text-center">
          <p className="text-[var(--text-muted)]">
            {repasses.length === 0
              ? "Nenhum carro marcado pra subir ainda."
              : "Nenhum carro com esses filtros."}
          </p>
          {repasses.length === 0 && (
            <button
              type="button"
              onClick={() => setEscolherVeiculo(true)}
              className="mt-3 inline-flex items-center gap-1.5 rounded-md bg-[var(--brand-700)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--brand-800)]"
            >
              <Plus className="h-3.5 w-3.5" /> Marcar primeiro carro
            </button>
          )}
        </div>
      ) : (
        <TabelaRepasses
          repasses={filtrados}
          lojas={lojas}
          diasPatioPorChassi={diasPatioPorChassi}
          reservadoPorChassi={reservadoPorChassi}
          selecionados={selecionados}
          onToggleUm={toggleUm}
          onToggleTodos={toggleTodos}
          onMarcarSubido={handleMarcarSubido}
          onAbrirVendido={setVendidoRepasse}
          onAbrirNaoVendido={setNaoVendidoRepasse}
          onReverter={handleReverterSubido}
          onRemover={handleRemover}
          onConferirSumido={handleConferirSumido}
          onPatchCampos={handlePatchCampos}
          onGerarAnuncio={setAnuncioRepasse}
          interessadosPorRepasse={interessadosPorRepasse}
          gastosPorRepasse={gastosPorRepasse}
          processando={processando}
        />
      )}

      <EscolherVeiculoModal
        open={escolherVeiculo}
        onClose={() => setEscolherVeiculo(false)}
        onSelect={(v) => {
          setEscolherVeiculo(false);
          setVeiculoSelecionado(v);
        }}
      />

      {veiculoSelecionado && (
        <MarcarRepasseModal
          veiculo={veiculoSelecionado}
          open={true}
          onClose={() => setVeiculoSelecionado(null)}
          onSuccess={() => {
            setVeiculoSelecionado(null);
            void recarregar();
          }}
        />
      )}

      {anuncioRepasse && (
        <AnuncioModal
          key={anuncioRepasse.id}
          repasse={anuncioRepasse}
          open={true}
          onClose={() => setAnuncioRepasse(null)}
        />
      )}

      {vendidoRepasse && (
        <MarcarVendidoModal
          key={`vendido-${vendidoRepasse.id}`}
          repasse={vendidoRepasse}
          gastos={gastosDo(gastosPorRepasse, vendidoRepasse.id)}
          open={true}
          onClose={() => setVendidoRepasse(null)}
          onConfirm={(input) => handleMarcarVendido(vendidoRepasse.id, input)}
        />
      )}

      {naoVendidoRepasse && (
        <MarcarNaoVendidoModal
          key={`naovendido-${naoVendidoRepasse.id}`}
          repasse={naoVendidoRepasse}
          open={true}
          onClose={() => setNaoVendidoRepasse(null)}
          onConfirm={({ motivo }) => handleMarcarNaoVendido(naoVendidoRepasse.id, motivo)}
        />
      )}
    </div>
  );
}

function TabelaRepasses({
  repasses,
  lojas,
  selecionados,
  onToggleUm,
  onToggleTodos,
  onMarcarSubido,
  onAbrirVendido,
  onAbrirNaoVendido,
  onReverter,
  onRemover,
  onConferirSumido,
  onPatchCampos,
  onGerarAnuncio,
  interessadosPorRepasse,
  gastosPorRepasse,
  processando,
  diasPatioPorChassi,
  reservadoPorChassi,
}: {
  repasses: Repasse[];
  lojas: ReturnType<typeof useInventory>["lojas"];
  diasPatioPorChassi: Map<string, number | null>;
  reservadoPorChassi: Map<string, boolean>;
  selecionados: Set<number>;
  onToggleUm: (id: number) => void;
  onToggleTodos: () => void;
  onMarcarSubido: (id: number) => void;
  onAbrirVendido: (repasse: Repasse) => void;
  onAbrirNaoVendido: (repasse: Repasse) => void;
  onReverter: (id: number) => void;
  onRemover: (id: number) => void;
  onConferirSumido: (id: number) => void;
  onPatchCampos: (id: number, patch: RepasseCamposManuaisPatch) => void | Promise<void>;
  onGerarAnuncio: (repasse: Repasse) => void;
  interessadosPorRepasse: Map<number, number>;
  /** null = a query de gastos falhou → margens indisponíveis (ver `gastosDo`). */
  gastosPorRepasse: Map<number, number[]> | null;
  processando: boolean;
}) {
  const todosSelecionados =
    repasses.length > 0 && repasses.every((r) => selecionados.has(r.id));
  const algunsSelecionados = repasses.some((r) => selecionados.has(r.id));

  return (
    <div className="overflow-x-auto rounded-lg border border-[var(--border-soft)] bg-[var(--bg-surface)]">
      {/*
       * `min-w-max` força a tabela a crescer pra acomodar todas as colunas com
       * espaço respiratório (os min-w dos selects/inputs viram lei). Quando o
       * total ultrapassa a largura disponível, o `overflow-x-auto` do parent
       * ativa scroll horizontal. Placa e Ações ficam sticky pra navegação.
       */}
      <table className="min-w-max text-sm">
        <thead className="border-b border-[var(--border-soft)] bg-[var(--bg-muted)] text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          <tr>
            <Th className="sticky left-0 z-20 bg-[var(--bg-muted)]">
              <input
                type="checkbox"
                checked={todosSelecionados}
                ref={(el) => {
                  if (el) el.indeterminate = algunsSelecionados && !todosSelecionados;
                }}
                onChange={onToggleTodos}
                aria-label="Selecionar todos"
              />
            </Th>
            <Th className="sticky left-[44px] z-20 bg-[var(--bg-muted)]">Placa</Th>
            <Th>Modelo</Th>
            <Th>Ano</Th>
            <Th className="text-right">KM</Th>
            <Th>Loja</Th>
            <Th>Pátio</Th>
            <Th className="text-right">Dias em estoque</Th>
            <Th className="text-right">Preço atual</Th>
            <Th className="text-right">Custo</Th>
            {/* Campos manuais (Caminho B — inline edit) */}
            <Th>IPVA</Th>
            <Th>Doc</Th>
            <Th>Cautelar</Th>
            <Th className="text-right">Valor pra subir</Th>
            <Th className="text-right">Bônus</Th>
            {/* Sinais de mercado do Auto Avaliar (arquivo Veículos em Oferta) —
                deliberadamente longe das colunas de custo: são coisas diferentes. */}
            <Th className="text-right">Maior oferta</Th>
            <Th className="text-right">Anúncios</Th>
            <Th>Observação</Th>
            <Th>Status</Th>
            <Th className="text-right">Resultado</Th>
            <Th>Data marcado</Th>
            <Th className="sticky right-0 z-20 bg-[var(--bg-muted)]" />
          </tr>
        </thead>
        <tbody>
          {repasses.map((r) => {
            const dias = diasPatioPorChassi.get(r.chassi) ?? null;
            const reservado = reservadoPorChassi.get(r.chassi) === true;
            const isSel = selecionados.has(r.id);
            // bg que as células sticky precisam carregar pra não ficarem transparentes
            // ao scroll horizontal. Tem que casar com row normal/selecionada/hover.
            const stickyBg = isSel
              ? "bg-[var(--brand-50)] group-hover:bg-[var(--brand-100)] dark:bg-[#1a2540] dark:group-hover:bg-[#23304f]"
              : "bg-[var(--bg-surface)] group-hover:bg-[var(--bg-muted)]";
            return (
              <tr
                key={r.id}
                className={cn(
                  "group border-b border-[var(--border-soft)] last:border-0 hover:bg-[var(--bg-muted)]",
                  isSel && "bg-[var(--brand-50)]/50 dark:bg-[var(--brand-900)]/10",
                )}
              >
                <Td className={cn("sticky left-0 z-10", stickyBg)}>
                  <input
                    type="checkbox"
                    checked={isSel}
                    onChange={() => onToggleUm(r.id)}
                    aria-label={`Selecionar ${r.placa}`}
                  />
                </Td>
                <Td className={cn("sticky left-[44px] z-10 font-mono text-xs", stickyBg)}>{r.placa}</Td>
                <Td>
                  <div className="flex items-center gap-1.5">
                    <span className="font-medium text-[var(--text-strong)]">{r.modelo}</span>
                    {reservado && (
                      <span
                        className="inline-flex items-center rounded-full bg-red-100 px-1.5 py-0.5 text-[11px] font-semibold text-red-800 dark:bg-red-950/40 dark:text-red-300"
                        title="Carro reservado no estoque — não subir no Auto Avaliar"
                      >
                        Reservado
                      </span>
                    )}
                  </div>
                  {r.marca && <div className="text-[11px] text-[var(--text-muted)]">{r.marca}</div>}
                </Td>
                <Td className="text-xs text-[var(--text-muted)]">{r.ano_modelo ?? "—"}</Td>
                <Td className="text-right text-xs tabular-nums">{formatInt(r.km)}</Td>
                <Td className="text-xs">
                  {r.loja_origem != null ? nomeOuCodigo(lojas, r.loja_origem) : "—"}
                </Td>
                <Td className="text-xs">{r.patio_origem ?? "—"}</Td>
                <Td className="text-right text-xs tabular-nums">{dias != null ? `${dias}d` : "—"}</Td>
                <Td className="text-right tabular-nums">{formatBRL(r.preco_atual)}</Td>
                <Td className="text-right tabular-nums">{formatBRL(r.valor_aquisicao)}</Td>

                {/* IPVA (+ responsável condicional quando em aberto) */}
                <Td>
                  <div className="flex flex-col gap-1">
                    <IpvaSelect
                      value={r.ipva_status}
                      onChange={(v) => {
                        // Ao sair de "em aberto", limpa o responsável (não faz sentido).
                        const patch: RepasseCamposManuaisPatch =
                          v === "em_aberto"
                            ? { ipva_status: v }
                            : { ipva_status: v, ipva_responsavel: null };
                        void onPatchCampos(r.id, patch);
                      }}
                      placa={r.placa}
                    />
                    {r.ipva_status === "em_aberto" && (
                      <IpvaResponsavelSelect
                        value={r.ipva_responsavel}
                        onChange={(v) => void onPatchCampos(r.id, { ipva_responsavel: v })}
                        placa={r.placa}
                      />
                    )}
                  </div>
                </Td>

                {/* Doc */}
                <Td>
                  <DocSelect
                    value={r.documentacao_status}
                    onChange={(v) => void onPatchCampos(r.id, { documentacao_status: v })}
                    placa={r.placa}
                  />
                </Td>

                {/* Cautelar manual */}
                <Td>
                  <CautelarSelect
                    value={r.cautelar_status_manual}
                    onChange={(v) => void onPatchCampos(r.id, { cautelar_status_manual: v })}
                    placa={r.placa}
                  />
                </Td>

                {/* Valor pra subir (o lance que vai dar) */}
                <Td className="text-right">
                  <ValorInput
                    value={r.valor_subir}
                    onCommit={(v) => void onPatchCampos(r.id, { valor_subir: v })}
                    ariaLabel={`Valor pra subir de ${r.placa}`}
                  />
                </Td>

                {/* Bônus (derivado: Custo − Valor pra subir; só quando > 0) */}
                <Td className="text-right tabular-nums">
                  {(() => {
                    const bonus = calcularBonus(r);
                    return bonus != null ? (
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                        {formatBRL(bonus)}
                      </span>
                    ) : (
                      <span className="text-[var(--text-subtle)]">—</span>
                    );
                  })()}
                </Td>

                {/* Maior oferta recebida no Auto Avaliar, lida contra o custo real */}
                <Td className="text-right">
                  <MaiorOfertaCell repasse={r} gastos={gastosDo(gastosPorRepasse, r.id)} />
                </Td>

                {/* Qtde de anúncios ativos — contexto competitivo, não valor.
                    0 é medição real ("sem anúncio ativo"); null é "não medido". */}
                <Td className="text-right tabular-nums text-xs">
                  {r.qtde_anuncios != null ? (
                    <span
                      className="text-[var(--text-body)]"
                      title="Anúncios ativos do mesmo carro no Auto Avaliar"
                    >
                      {formatInt(r.qtde_anuncios)}
                    </span>
                  ) : (
                    <span className="text-[var(--text-subtle)]">—</span>
                  )}
                </Td>

                {/* Observação */}
                <Td>
                  <ObservacaoInput
                    value={r.observacoes}
                    onCommit={(v) => void onPatchCampos(r.id, { observacoes: v })}
                    placa={r.placa}
                  />
                </Td>

                <Td>
                  <div className="flex flex-col items-start gap-1">
                    <StatusBadge status={r.status} />
                    {aguardandoConferencia(r) && (
                      <SumidoBadge
                        sumidoEm={r.sumido_em}
                        placa={r.placa}
                        processando={processando}
                        onConferido={() => onConferirSumido(r.id)}
                      />
                    )}
                  </div>
                </Td>
                <Td className="text-right">
                  <ResultadoCell repasse={r} gastos={gastosDo(gastosPorRepasse, r.id)} />
                </Td>
                <Td className="text-xs text-[var(--text-muted)]">{formatDataBR(r.data_marcado)}</Td>
                <Td className={cn("sticky right-0 z-10", stickyBg)}>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onGerarAnuncio(r)}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-body)] hover:bg-[var(--bg-muted)]"
                      title="Gerar texto de anúncio pro Auto Avaliar"
                      aria-label={`Gerar anúncio de ${r.placa}`}
                    >
                      <FileText className="h-3 w-3" /> Anúncio
                    </button>
                    {/* AC30 — deep-link pra aba de precificação com o carro já carregado. */}
                    <Link
                      href={`/precificar?placa=${encodeURIComponent(r.placa)}`}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-body)] hover:bg-[var(--bg-muted)]"
                      title="Sugerir Mínimo e Compre por sobre o Custo do repasse"
                    >
                      <Calculator className="h-3 w-3" /> Precificar
                    </Link>
                    <Link
                      href={`/repasses/${r.id}/interessados`}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-body)] hover:bg-[var(--bg-muted)]"
                      title="Interessados que visualizaram o anúncio no Auto Avaliar"
                    >
                      <Users className="h-3 w-3" /> Interessados
                      {(() => {
                        const n = interessadosPorRepasse.get(r.id) ?? 0;
                        return n > 0 ? (
                          <span className="rounded-full bg-[var(--brand-100)] px-1.5 text-[11px] font-semibold text-[var(--brand-800)] dark:bg-[var(--brand-900)] dark:text-[var(--brand-100)]">
                            {n}
                          </span>
                        ) : null;
                      })()}
                    </Link>
                    {r.status === "marcado" && (
                      <button
                        type="button"
                        onClick={() => onMarcarSubido(r.id)}
                        disabled={processando}
                        className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                        title="Marcar como publicado no Auto Avaliar"
                      >
                        <CheckCircle2 className="h-3 w-3" /> Já subi
                      </button>
                    )}
                    {r.status === "subido" && (
                      <>
                        <button
                          type="button"
                          onClick={() => onAbrirVendido(r)}
                          className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-emerald-800"
                          title="Registrar venda"
                        >
                          <CheckCircle2 className="h-3 w-3" /> Vendido
                        </button>
                        <button
                          type="button"
                          onClick={() => onAbrirNaoVendido(r)}
                          className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-800 hover:bg-red-100 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
                          title="Marcar como não vendido"
                        >
                          <XCircle className="h-3 w-3" /> Não vendeu
                        </button>
                      </>
                    )}
                    {(r.status === "vendido" || r.status === "nao_vendido") && (
                      <button
                        type="button"
                        onClick={() => onReverter(r.id)}
                        className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-strong)] hover:underline"
                        title="Reabrir como publicado no Auto Avaliar"
                      >
                        <RotateCcw className="h-3 w-3" /> Reabrir
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onRemover(r.id)}
                      disabled={processando}
                      className="inline-flex items-center gap-1 text-[11px] text-red-700 hover:underline disabled:opacity-50 dark:text-red-400"
                      title="Remover da lista"
                    >
                      <Trash2 className="h-3 w-3" /> Remover
                    </button>
                  </div>
                </Td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ─── Inline edit components ─────────────────────────────────────────────────

const SELECT_BASE =
  "w-full rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] text-[var(--text-body)] focus:border-[var(--brand-500)] focus:outline-none";

/** Cor de fundo do select por status preenchido. Cells vazias mantêm bg neutro. */
function corIpva(s: IpvaStatus | null): string {
  if (s === "pago") return "bg-emerald-50 dark:bg-emerald-950/30";
  if (s === "em_aberto") return "bg-amber-50 dark:bg-amber-950/30";
  if (s === "nao_verificado") return "bg-[var(--bg-muted)]";
  return "";
}
function corDoc(s: DocStatus | null): string {
  if (s === "ok") return "bg-emerald-50 dark:bg-emerald-950/30";
  if (s === "pendente") return "bg-amber-50 dark:bg-amber-950/30";
  if (s === "irregular") return "bg-red-50 dark:bg-red-950/30";
  if (s === "nao_verificado") return "bg-[var(--bg-muted)]";
  return "";
}
function corCautelar(s: CautelarStatus | null): string {
  if (s === "conforme") return "bg-emerald-50 dark:bg-emerald-950/30";
  if (s === "nao_conforme") return "bg-red-50 dark:bg-red-950/30";
  if (s === "nao_verificado") return "bg-[var(--bg-muted)]";
  return "";
}

function IpvaSelect({
  value,
  onChange,
  placa,
}: {
  value: IpvaStatus | null;
  onChange: (v: IpvaStatus | null) => void;
  placa: string;
}) {
  return (
    <select
      aria-label={`IPVA de ${placa}`}
      className={cn(SELECT_BASE, "min-w-[130px]", corIpva(value))}
      value={value ?? ""}
      onChange={(e) => {
        const v = e.target.value;
        onChange(v === "" ? null : (v as IpvaStatus));
      }}
    >
      <option value="">—</option>
      {IPVA_VALUES.map((v) => (
        <option key={v} value={v}>
          {IPVA_LABEL[v]}
        </option>
      ))}
    </select>
  );
}

/**
 * Sub-select de quem paga o IPVA quando está "em aberto". Só aparece nesse caso.
 *
 * Default visual: quando `ipva_responsavel` é null, mostra "Por conta do
 * comprador" como selecionado (é o default de negócio que o anúncio usa). O
 * valor só é persistido quando o Marcos escolhe explicitamente.
 */
function IpvaResponsavelSelect({
  value,
  onChange,
  placa,
}: {
  value: IpvaResponsavel | null;
  onChange: (v: IpvaResponsavel) => void;
  placa: string;
}) {
  return (
    <select
      aria-label={`Responsável pelo IPVA de ${placa}`}
      className={cn(SELECT_BASE, "min-w-[130px] text-[11px]")}
      value={value ?? "comprador"}
      onChange={(e) => onChange(e.target.value as IpvaResponsavel)}
    >
      {IPVA_RESPONSAVEL_VALUES.map((v) => (
        <option key={v} value={v}>
          {IPVA_RESPONSAVEL_LABEL[v]}
        </option>
      ))}
    </select>
  );
}

function DocSelect({
  value,
  onChange,
  placa,
}: {
  value: DocStatus | null;
  onChange: (v: DocStatus | null) => void;
  placa: string;
}) {
  return (
    <select
      aria-label={`Documentação de ${placa}`}
      className={cn(SELECT_BASE, "min-w-[140px]", corDoc(value))}
      value={value ?? ""}
      onChange={(e) => {
        const v = e.target.value;
        onChange(v === "" ? null : (v as DocStatus));
      }}
    >
      <option value="">—</option>
      {DOC_VALUES.map((v) => (
        <option key={v} value={v}>
          {DOC_LABEL[v]}
        </option>
      ))}
    </select>
  );
}

function CautelarSelect({
  value,
  onChange,
  placa,
}: {
  value: CautelarStatus | null;
  onChange: (v: CautelarStatus | null) => void;
  placa: string;
}) {
  return (
    <select
      aria-label={`Cautelar de ${placa}`}
      className={cn(SELECT_BASE, "min-w-[140px]", corCautelar(value))}
      value={value ?? ""}
      onChange={(e) => {
        const v = e.target.value;
        onChange(v === "" ? null : (v as CautelarStatus));
      }}
    >
      <option value="">—</option>
      {CAUTELAR_VALUES.map((v) => (
        <option key={v} value={v}>
          {CAUTELAR_LABEL[v]}
        </option>
      ))}
    </select>
  );
}

/**
 * Input genérico pra valor R$. Mantém estado local (string) durante edição;
 * commita no banco apenas no blur ou Enter — evita request a cada tecla.
 * Sem debounce porque o blur já cobre o caso natural de "perdi o foco".
 *
 * Usado por "Valor pra subir" (parser BR, commit no blur/Enter, Escape reverte).
 */
function ValorInput({
  value,
  onCommit,
  ariaLabel,
}: {
  value: number | null;
  onCommit: (v: number | null) => void;
  ariaLabel: string;
}) {
  const [draft, setDraft] = useState<string>(value != null ? String(value) : "");

  // Sincroniza quando a prop muda (ex.: rollback de erro vindo do pai).
  useEffect(() => {
    setDraft(value != null ? String(value) : "");
  }, [value]);

  function commit() {
    const parsed = parseValorBR(draft);
    if (parsed === value) return; // sem mudança
    onCommit(parsed);
  }

  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={ariaLabel}
      placeholder="R$"
      className={cn(
        "w-full min-w-[140px] rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-right text-[11px] tabular-nums text-[var(--text-body)] focus:border-[var(--brand-500)] focus:outline-none",
        value != null && "bg-emerald-50 dark:bg-emerald-950/30",
      )}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          setDraft(value != null ? String(value) : "");
          e.currentTarget.blur();
        }
      }}
    />
  );
}

/**
 * Input de observação inline. Commit no blur ou Enter (sem nova linha — texto
 * curto, livre). Truncamento natural via overflow do input (não precisa de
 * preview separado).
 */
function ObservacaoInput({
  value,
  onCommit,
  placa,
}: {
  value: string | null;
  onCommit: (v: string | null) => void;
  placa: string;
}) {
  const [draft, setDraft] = useState<string>(value ?? "");

  useEffect(() => {
    setDraft(value ?? "");
  }, [value]);

  // Debounce 600ms — caso usuário digite muito sem dar blur.
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /**
   * `override` existe pra evitar stale closure: como `setDraft` é async, o
   * draft do state no onChange seguinte ainda reflete o render anterior.
   * Quando o caller já tem o valor "fresh" (ex.: e.target.value), passa via
   * override pra garantir que o commit use o que o usuário acabou de digitar.
   */
  function commit(immediate: boolean, override?: string) {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    const fonte = override ?? draft;
    const novo = fonte.trim() === "" ? null : fonte;
    const atual = value ?? null;
    if (novo === atual) return;
    if (immediate) {
      onCommit(novo);
    } else {
      timeoutRef.current = setTimeout(() => onCommit(novo), 600);
    }
  }

  useEffect(() => {
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, []);

  return (
    <input
      type="text"
      aria-label={`Observação de ${placa}`}
      placeholder="—"
      className="w-full min-w-[220px] truncate rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] text-[var(--text-body)] focus:border-[var(--brand-500)] focus:outline-none"
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        commit(false, e.target.value);
      }}
      onBlur={() => commit(true)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          setDraft(value ?? "");
          e.currentTarget.blur();
        }
      }}
    />
  );
}

const STATUS_BADGE_COR: Record<RepasseStatus, string> = {
  marcado: "bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300",
  subido: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300",
  vendido: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300",
  nao_vendido: "bg-red-100 text-red-800 dark:bg-red-950/40 dark:text-red-300",
  cancelado: "bg-[var(--bg-muted)] text-[var(--text-muted)]",
};

const STATUS_BADGE_ICONE: Record<RepasseStatus, string> = {
  marcado: "🟡",
  subido: "🔵",
  vendido: "🟢",
  nao_vendido: "🔴",
  cancelado: "⚪",
};

function StatusBadge({ status }: { status: RepasseStatus }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold",
        STATUS_BADGE_COR[status],
      )}
      title={STATUS_LABEL[status]}
    >
      <span>{STATUS_BADGE_ICONE[status]}</span>
      {STATUS_BADGE_CURTO[status]}
    </span>
  );
}

/**
 * Sinal de Sumido na linha + "Conferido". Só aparece enquanto o Sumido aguarda
 * conferência (status de anúncio); Vendido/Não vendeu já resolvem o desfecho.
 */
function SumidoBadge({
  sumidoEm,
  placa,
  processando,
  onConferido,
}: {
  sumidoEm: string | null;
  placa: string;
  processando: boolean;
  onConferido: () => void;
}) {
  const desde = sumidoEm ? new Date(sumidoEm).toLocaleDateString("pt-BR") : null;
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        className="inline-flex items-center gap-1 rounded-full bg-orange-100 px-2 py-0.5 text-[11px] font-semibold text-orange-800 dark:bg-orange-950/50 dark:text-orange-300"
        title="Estava Publicado no Auto Avaliar e saiu do arquivo sem registro de venda. Não foi apagado: só está sinalizado para conferência."
      >
        <Flag className="h-2.5 w-2.5" /> Sumido{desde ? ` desde ${desde}` : ""}
      </span>
      <button
        type="button"
        onClick={onConferido}
        disabled={processando}
        className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-strong)] hover:underline disabled:opacity-50"
        title="Conferi: o carro continua Publicado no Auto Avaliar. Tira o sinal de Sumido."
        aria-label={`Marcar Sumido ${placa} como conferido`}
      >
        Conferido
      </button>
    </span>
  );
}

/** Cor do texto da margem por classificação canônica do semáforo. */
const COR_MARGEM_TEXTO: Record<CorMargem, string> = {
  verde: "text-emerald-700 dark:text-emerald-400",
  amarelo: "text-yellow-700 dark:text-yellow-400",
  laranja: "text-orange-700 dark:text-orange-400",
  vermelho: "text-red-700 dark:text-red-400",
  neutro: "text-[var(--text-muted)]",
};

/** Coluna "Resultado": vendido → valor + margem; nao_vendido → texto; senão "—". */
function ResultadoCell({
  repasse,
  gastos,
}: {
  repasse: Repasse;
  /** null = a query de gastos falhou → margem indisponível, nunca otimista. */
  gastos: ReadonlyArray<number> | null;
}) {
  if (repasse.status === "nao_vendido") {
    return <span className="text-xs text-red-700 dark:text-red-400">Não vendido</span>;
  }
  if (repasse.status === "vendido") {
    // Margem sobre custo_real (compra de repasse + gastos) — NUNCA valor_aquisicao.
    // Sem os gastos o custo_real fica incompleto: margem indisponível, não parcial.
    const margem = gastos == null ? null : calcularMargemVenda(repasse, gastos);
    const { cor } = gastos == null
      ? ({ cor: "neutro" } as const)
      : classificarMargemVenda(repasse, gastos);
    return (
      <div className="flex flex-col items-end">
        <span className="text-xs font-medium tabular-nums text-[var(--text-strong)]">
          {formatBRL(repasse.valor_vendido)}
        </span>
        {margem == null ? (
          <span
            className="text-[11px] text-[var(--text-muted)]"
            title={
              gastos == null
                ? "Falha ao carregar os gastos do repasse — margem indisponível"
                : "Sem valor de compra do repasse — margem indisponível"
            }
          >
            margem —
          </span>
        ) : (
          <span
            className={cn("text-[11px] font-semibold tabular-nums", COR_MARGEM_TEXTO[cor])}
            title={COR_MARGEM_LABEL[cor]}
          >
            {formatBRL(margem)}
          </span>
        )}
      </div>
    );
  }
  return <span className="text-[var(--text-subtle)]">—</span>;
}

/**
 * Coluna "Maior oferta" — o maior lance que o carro já recebeu no Auto Avaliar,
 * lido CONTRA O CUSTO REAL (Story 2.2 / AC18-AC19).
 *
 * ┌─ REGRA DE OURO ────────────────────────────────────────────────────────────┐
 * │ custo_real = valor_compra_repasse + Σ repasse_gastos, via `margem-repasse`. │
 * │ NUNCA valor_aquisicao — aquele é custo de VAREJO e acenderia vermelho falso.│
 * └─────────────────────────────────────────────────────────────────────────────┘
 *
 * O número é pintado em tom próprio (âmbar/índigo, não o verde/vermelho de
 * custo) porque é OFERTA DE MERCADO, não dinheiro que a Navesa gastou. A linha
 * de baixo é a distância até o custo — a conta que o Marcos hoje faz de cabeça.
 * Sem oferta, nenhuma comparação é exibida: não se inventa semáforo sobre
 * ausência de dado.
 */
function MaiorOfertaCell({
  repasse,
  gastos,
}: {
  repasse: Repasse;
  /** null = a query de gastos falhou → sem custo real confiável, sem comparação. */
  gastos: ReadonlyArray<number> | null;
}) {
  const oferta = repasse.valor_maior_oferta;
  if (oferta == null) {
    return <span className="text-[var(--text-subtle)]">—</span>;
  }

  const custoReal = gastos == null ? null : calcularCustoReal(repasse.valor_compra_repasse, gastos);
  const delta = calcularMargemValor(oferta, custoReal);

  return (
    <div className="flex flex-col items-end">
      <span
        className="text-xs font-semibold tabular-nums text-indigo-700 dark:text-indigo-300"
        title="Maior oferta recebida no Auto Avaliar — informação de mercado, não custo"
      >
        {formatBRL(oferta)}
      </span>
      {delta == null ? (
        <span
          className="text-[11px] text-[var(--text-muted)]"
          title={
            gastos == null
              ? "Falha ao carregar os gastos do repasse — Custo do repasse indisponível"
              : "Sem valor de compra do repasse — Custo do repasse indisponível"
          }
        >
          vs custo —
        </span>
      ) : (
        <span
          className={cn(
            "text-[11px] font-semibold tabular-nums",
            delta < 0
              ? "text-red-700 dark:text-red-400"
              : "text-emerald-700 dark:text-emerald-400",
          )}
          title={`Maior oferta ${formatBRLCents(oferta)} − Custo do repasse ${formatBRLCents(custoReal)} = ${formatBRLCents(delta)} (compra de repasse + gastos; nunca valor de aquisição)`}
        >
          {delta < 0 ? "−" : "+"}
          {formatBRL(Math.abs(delta))} vs custo
        </span>
      )}
    </div>
  );
}

function Th({ children, className }: { children?: React.ReactNode; className?: string }) {
  return <th className={cn("px-3 py-2 text-left", className)}>{children}</th>;
}

function Td({ children, className }: { children?: React.ReactNode; className?: string }) {
  return <td className={cn("px-3 py-2", className)}>{children}</td>;
}

function Kpi({
  label,
  value,
  icon,
  hint,
  tone = "neutro",
}: {
  label: string;
  value: string;
  icon?: React.ReactNode;
  hint?: string;
  tone?: "neutro" | "good" | "warn" | "bad" | "info";
}) {
  const toneClass =
    tone === "good"
      ? "text-emerald-700 dark:text-emerald-400"
      : tone === "warn"
        ? "text-amber-700 dark:text-amber-400"
        : tone === "bad"
          ? "text-red-700 dark:text-red-400"
          : tone === "info"
            ? "text-blue-700 dark:text-blue-400"
            : "text-[var(--text-body)]";
  return (
    <div className="rounded-lg border border-[var(--border-soft)] bg-[var(--bg-surface)] p-4">
      <p className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
        {icon}
        {label}
      </p>
      <p className={cn("mt-1 text-xl font-bold tabular-nums", toneClass)}>
        {value}
        {hint && (
          <span className="ml-1 align-middle text-[11px] font-medium text-[var(--text-muted)]">
            · {hint}
          </span>
        )}
      </p>
    </div>
  );
}

function formatDataBR(yyyymmdd: string | null): string {
  if (!yyyymmdd) return "—";
  const [y, m, d] = yyyymmdd.split("-");
  if (!y || !m || !d) return yyyymmdd;
  return `${d}/${m}/${y}`;
}
