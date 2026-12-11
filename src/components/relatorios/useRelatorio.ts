"use client";

/**
 * Estado vivo de UM relatório salvo: definição, carros manuais, células (com trava otimista),
 * históricos, AA vigente, último diff do NBS e quem é quem. Realtime (~1 s) nas tabelas da
 * 060 + recarga leve ao voltar o foco / a cada 30 s (se o Realtime cair, nada fica velho).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getSupabase } from "@/lib/data/supabase";
import { useInventoryStore } from "@/lib/store/inventoryStore";
import { criarUltimaRequisicao } from "@/lib/relatorios/requisicao";
import type { AvaliacaoAA } from "@/lib/aa/custo-aa";
import { lerDefinicao, type LeituraDefinicao } from "@/lib/relatorios/definicao";
import type { CarroManual, EventoEstoque } from "@/lib/relatorios/membros";
import {
  aplicarErro,
  aplicarResposta,
  aplicarServidor,
  celulaDaLinha,
  CELULA_VAZIA,
  iniciarSalvar,
  type EstadoCelula,
  type LinhaValor,
  type ValorCelula,
} from "@/lib/relatorios/celula";
import {
  carregarAAVigente,
  carregarNomes,
  carregarRelatorio,
  definirCarro,
  listarCarros,
  listarEventosCarro,
  listarEventosEstoque,
  listarEventosValor,
  listarValores,
  marcarVisita,
  salvarRelatorio,
  salvarValor,
  ultimaExecucaoNbs,
  ultimoImportAA,
  usuarioAtualId,
  type EventoCarro,
  type EventoValor,
  type ExecucaoDiff,
  type RelatorioSalvoRow,
} from "@/lib/relatorios/queries";

export const chaveCelula = (chassi: string, colunaId: string) => `${chassi}|${colunaId}`;

export type StatusCarga = "carregando" | "pronto" | "erro" | "nao_encontrado";

export type DadosRelatorio = {
  status: StatusCarga;
  erro: string | null;
  rel: RelatorioSalvoRow | null;
  leitura: LeituraDefinicao | null;
  manuais: Map<string, CarroManual>;
  celulas: Map<string, EstadoCelula>;
  eventosValor: EventoValor[];
  eventosCarro: EventoCarro[];
  eventosEstoque: EventoEstoque[];
  diffLigado: boolean;
  nbs: ExecucaoDiff | null;
  aa: { porPlaca: Map<string, AvaliacaoAA>; disponivel: boolean };
  aaImport: { criado_em: string; arquivo_nome: string | null } | null;
  /** Último import do AA tem mais de 1 dia (selo amarelo). */
  aaVelho: boolean;
  /** A 1ª busca da AA já respondeu (antes disso, não dá para dizer "indisponível"). */
  aaCarregado: boolean;
  nomes: Map<string, string>;
  meuId: string | null;
  /** "Desde a sua última visita" (relatorio_marcar_visita). */
  corte: string | null;
  realtime: boolean;
};

const VAZIO: DadosRelatorio = {
  status: "carregando",
  erro: null,
  rel: null,
  leitura: null,
  manuais: new Map(),
  celulas: new Map(),
  eventosValor: [],
  eventosCarro: [],
  eventosEstoque: [],
  diffLigado: false,
  nbs: null,
  aa: { porPlaca: new Map(), disponivel: false },
  aaImport: null,
  aaVelho: false,
  aaCarregado: false,
  nomes: new Map(),
  meuId: null,
  corte: null,
  realtime: false,
};

const velho = (i: { criado_em: string } | null) => (i ? Date.now() - Date.parse(i.criado_em) > 86_400_000 : false);

function mapaManuais(linhas: readonly CarroManual[]): Map<string, CarroManual> {
  return new Map(linhas.map((c) => [c.chassi, c]));
}

/** Junta o que veio do servidor nas células sem rebaixar versão nem apagar rascunho/conflito. */
function mesclarValores(atual: Map<string, EstadoCelula>, linhas: readonly LinhaValor[]): Map<string, EstadoCelula> {
  const out = new Map(atual);
  for (const l of linhas) {
    const k = chaveCelula(l.chassi, l.coluna_id);
    out.set(k, aplicarServidor(out.get(k) ?? CELULA_VAZIA, celulaDaLinha(l)));
  }
  return out;
}

/**
 * @param placasEstoque placas do estoque atual (a AA vigente é buscada só para elas); a AA é
 *   recarregada quando o conjunto muda (ex.: o estoque terminou de carregar).
 */
export function useRelatorio(id: string, placasEstoque: readonly string[]) {
  const [d, setD] = useState<DadosRelatorio>(VAZIO);
  const celulasRef = useRef(d.celulas);
  const corteRef = useRef<string | null>(null);
  useEffect(() => {
    celulasRef.current = d.celulas;
    corteRef.current = d.corte;
  }, [d.celulas, d.corte]);
  const visitaFeita = useRef(false);

  const atualizar = useCallback((patch: Partial<DadosRelatorio> | ((x: DadosRelatorio) => Partial<DadosRelatorio>)) => {
    setD((x) => ({ ...x, ...(typeof patch === "function" ? patch(x) : patch) }));
  }, []);

  const recarregarRel = useCallback(async () => {
    const rel = await carregarRelatorio(id);
    atualizar((x) => {
      if (!rel) return { status: "nao_encontrado", rel: null, leitura: null };
      if (x.rel && x.rel.versao > rel.versao) return {};
      return { rel, leitura: lerDefinicao(rel.definicao) };
    });
  }, [id, atualizar]);

  const recarregarCarros = useCallback(async () => {
    const [carros, eventosCarro] = await Promise.all([listarCarros(id), listarEventosCarro(id)]);
    atualizar({ manuais: mapaManuais(carros), eventosCarro });
  }, [id, atualizar]);

  const recarregarValores = useCallback(async () => {
    const [valores, eventosValor] = await Promise.all([listarValores(id), listarEventosValor(id)]);
    atualizar((x) => ({ celulas: mesclarValores(x.celulas, valores), eventosValor }));
  }, [id, atualizar]);

  const recarregarEstoque = useCallback(async (corte: string | null) => {
    const desde = corte ?? new Date(Date.now() - 7 * 86_400_000).toISOString();
    const [ev, nbs] = await Promise.all([listarEventosEstoque(desde), ultimaExecucaoNbs()]);
    atualizar({ eventosEstoque: ev.eventos, diffLigado: ev.disponivel && nbs != null, nbs });
  }, [atualizar]);

  const placasRef = useRef(placasEstoque);
  useEffect(() => {
    placasRef.current = placasEstoque;
  }, [placasEstoque]);

  // Só a busca mais recente vale (uma resposta velha/vazia não pode sobrescrever a nova).
  const [reqAA] = useState(criarUltimaRequisicao);
  const recarregarAA = useCallback(async () => {
    const placas = placasRef.current;
    if (placas.length === 0) return; // estoque ainda carregando: não busca com lista vazia
    const n = reqAA.nova();
    const [aa, aaImport] = await Promise.all([carregarAAVigente(placas), ultimoImportAA()]);
    if (!reqAA.ehAtual(n)) return;
    atualizar({ aa, aaImport, aaVelho: velho(aaImport), aaCarregado: true });
  }, [atualizar, reqAA]);

  // AA vigente: quando o estoque chega e sempre que o conjunto de placas muda.
  useEffect(() => {
    void recarregarAA().catch(() => undefined);
  }, [placasEstoque, recarregarAA]);

  const carregar = useCallback(async () => {
    atualizar({ status: "carregando", erro: null });
    try {
      const rel = await carregarRelatorio(id);
      if (!rel) {
        atualizar({ status: "nao_encontrado" });
        return;
      }
      let corte: string | null = null;
      if (!visitaFeita.current) {
        visitaFeita.current = true;
        try {
          corte = (await marcarVisita(id)).corte;
        } catch {
          corte = null;
        }
      }
      const [carros, valores, eventosValor, eventosCarro, nomes, meuId] = await Promise.all([
        listarCarros(id),
        listarValores(id),
        listarEventosValor(id),
        listarEventosCarro(id),
        carregarNomes(),
        usuarioAtualId(),
      ]);
      atualizar((x) => ({
        status: "pronto",
        rel,
        leitura: lerDefinicao(rel.definicao),
        manuais: mapaManuais(carros),
        celulas: mesclarValores(x.celulas, valores),
        eventosValor,
        eventosCarro,
        nomes,
        meuId,
        corte: corte ?? x.corte,
      }));
      await recarregarEstoque(corte);
    } catch (e) {
      atualizar({ status: "erro", erro: e instanceof Error ? e.message : String(e) });
    }
  }, [id, atualizar, recarregarEstoque]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial async via Supabase (mesmo padrão da ListaRodadas)
    void carregar();
  }, [carregar]);

  // Realtime: valores/carros/definição deste relatório + diff do NBS (recarrega o estoque).
  useEffect(() => {
    const sb = getSupabase();
    let timerDiff: number | undefined;
    const canal = sb
      .channel(`relatorio:${id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "relatorio_valor", filter: `relatorio_id=eq.${id}` }, (p) => {
        const l = p.new as LinhaValor | undefined;
        if (l && l.chassi) atualizar((x) => ({ celulas: mesclarValores(x.celulas, [l]) }));
        void listarEventosValor(id).then((eventosValor) => atualizar({ eventosValor }), () => undefined);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "relatorio_carro", filter: `relatorio_id=eq.${id}` }, () => {
        void recarregarCarros().catch(() => undefined);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "relatorio_salvo", filter: `id=eq.${id}` }, () => {
        void recarregarRel().catch(() => undefined);
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "estoque_diff_execucao" }, (p) => {
        // Só quando um diff TERMINA (concluido_em preenchido); várias execuções seguidas = 1 recarga.
        const nova = p.new as { concluido_em?: string | null } | undefined;
        if (!nova?.concluido_em) return;
        if (timerDiff) window.clearTimeout(timerDiff);
        timerDiff = window.setTimeout(() => {
          void useInventoryStore.getState().load();
          void recarregarEstoque(corteRef.current).catch(() => undefined);
        }, 1500);
      })
      .subscribe((status) => atualizar({ realtime: status === "SUBSCRIBED" }));
    return () => {
      if (timerDiff) window.clearTimeout(timerDiff);
      void sb.removeChannel(canal);
    };
  }, [id, atualizar, recarregarCarros, recarregarRel, recarregarEstoque]);

  // Rede de segurança: foco na aba e a cada 30 s.
  useEffect(() => {
    const leve = () => {
      if (document.visibilityState !== "visible") return;
      void Promise.all([recarregarValores(), recarregarCarros(), recarregarRel()]).catch(() => undefined);
    };
    window.addEventListener("focus", leve);
    const t = window.setInterval(leve, 30_000);
    return () => {
      window.removeEventListener("focus", leve);
      window.clearInterval(t);
    };
  }, [recarregarValores, recarregarCarros, recarregarRel]);

  /** Grava uma célula. `versao` explícita = [Manter o meu] (versão dela). */
  const salvarCelula = useCallback(
    async (p: { chassi: string; placa: string | null; colunaId: string; texto: boolean; valor: ValorCelula; versao?: number }) => {
      const k = chaveCelula(p.chassi, p.colunaId);
      const atual = celulasRef.current.get(k) ?? CELULA_VAZIA;
      const versao = p.versao ?? atual.servidor?.versao ?? 0;
      atualizar((x) => {
        const m = new Map(x.celulas);
        m.set(k, iniciarSalvar(m.get(k) ?? CELULA_VAZIA, p.valor));
        return { celulas: m };
      });
      try {
        const r = await salvarValor({
          relatorioId: id,
          chassi: p.chassi,
          colunaId: p.colunaId,
          valorNum: p.texto || typeof p.valor !== "number" ? null : p.valor,
          valorTexto: p.texto && typeof p.valor === "string" ? p.valor : null,
          versaoEsperada: versao,
          placa: p.placa,
        });
        atualizar((x) => {
          const m = new Map(x.celulas);
          m.set(k, aplicarResposta(m.get(k) ?? CELULA_VAZIA, r));
          return { celulas: m };
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        atualizar((x) => {
          const m = new Map(x.celulas);
          m.set(k, aplicarErro(m.get(k) ?? CELULA_VAZIA, msg));
          return { celulas: m };
        });
      }
    },
    [id, atualizar],
  );

  const definirCelula = useCallback(
    (chassi: string, colunaId: string, e: EstadoCelula) => {
      atualizar((x) => {
        const m = new Map(x.celulas);
        m.set(chaveCelula(chassi, colunaId), e);
        return { celulas: m };
      });
    },
    [atualizar],
  );

  const alterarCarro = useCallback(
    async (chassi: string, acao: "incluir" | "ocultar" | null, placa: string | null) => {
      await definirCarro(id, chassi, acao, placa);
      await recarregarCarros();
    },
    [id, recarregarCarros],
  );

  /** Edita nome/definição/privado com a versão que a tela conhece (conflito = recarrega e avisa). */
  const editarRelatorio = useCallback(
    async (patch: { nome?: string; definicao?: unknown; privado?: boolean }): Promise<"ok" | "conflito" | "sem_mudanca"> => {
      const rel = d.rel;
      if (!rel) return "conflito";
      const r = await salvarRelatorio({ id: rel.id, versao_esperada: rel.versao, ...patch });
      atualizar({ rel: r.relatorio, leitura: lerDefinicao(r.relatorio.definicao) });
      return r.status;
    },
    [d.rel, atualizar],
  );

  const celulas = d.celulas;
  const valorDe = useCallback(
    (chassi: string, colunaId: string): ValorCelula => {
      const e = celulas.get(chaveCelula(chassi, colunaId));
      if (!e) return null;
      if (e.status !== "ocioso" && e.meu !== undefined) return e.meu;
      return e.servidor?.valor ?? null;
    },
    [celulas],
  );

  const chassisComValor = useMemo(() => {
    const s = new Set<string>();
    for (const [k, e] of d.celulas) if (e.servidor?.valor != null) s.add(k.slice(0, k.indexOf("|")));
    return s;
  }, [d.celulas]);

  return {
    d,
    carregar,
    salvarCelula,
    definirCelula,
    alterarCarro,
    editarRelatorio,
    valorDe,
    chassisComValor,
    recarregarAA,
    recarregarValores,
  };
}
