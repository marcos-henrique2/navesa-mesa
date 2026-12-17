"use client";

/**
 * `/mesa/[rodada]/publicar` (mockup §5, decisão A5): card "PRÓXIMO" com os
 * campos na ordem do formulário do Auto Avaliar (Placa → Mínimo → Compre por →
 * Anúncio), cópia só de dígitos, atalhos 1–4 / Enter / J / K / U e "Já subi"
 * com desfazer. A fila é: decisão vigente completa + carro ainda no estoque.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Check, CheckCircle2, ChevronDown, Copy, Loader2, PartyPopper, Search, Undo2 } from "lucide-react";
import { showErrorToast, showInfoToast } from "@/components/ui/Toast";
import { cn } from "@/lib/utils";
import { gerarAnuncioMesa } from "@/lib/mesa/anuncio";
import { acaoDaTecla, placaParaCopia, valorParaCopia, type CampoCopia } from "@/lib/mesa/copiar";
import { placaCasa } from "@/lib/utils/placa";
import { chassisNoEstoque, itensComPublicacaoAnterior, marcarPublicado, repassesAtivosPorChassi } from "@/lib/mesa/queries";
import { rotuloRodada, type DecisaoVigente, type ItemRodada } from "@/lib/mesa/tipos";
import type { Repasse } from "@/lib/repasses/types";
import { BOTAO_PRIMARIO, BOTAO_SECUNDARIO, CabecalhoPasso, Carregando, FaixaErro, reaisTela } from "@/components/mesa/comum";
import { useRodada, type DadosRodada } from "@/components/mesa/useRodada";

type Aba = "faltam" | "subidos" | "todos";

type Linha = { item: ItemRodada; decisao: DecisaoVigente };

type Extras = {
  noEstoque: Set<string> | null;
  republicar: Set<number>;
  repasses: Map<string, Repasse>;
  falhou: boolean;
};

/** Intervalo mínimo entre dois "Já subi" (Enter segurado ou duplo clique pulariam carros). */
const INTERVALO_MIN_JA_SUBI_MS = 700;

const CHAVE_RETOMAR = (rodadaId: string) => `mesa:publicar:${rodadaId}`;

function alvoDigitavel(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName);
}

export function PublicarRodada({ numero }: { numero: number | null }) {
  const { estado, recarregar } = useRodada(numero);
  if (estado.fase === "carregando") return <Carregando texto="Carregando a fila de publicação…" />;
  if (estado.fase === "erro") return <FaixaErro mensagem={`Não consegui carregar a rodada. (${estado.mensagem})`} onTentar={() => void recarregar()} />;
  if (estado.fase === "nao_existe") return <FaixaErro mensagem="Rodada não encontrada." />;
  return <PublicarCarregado dados={estado.dados} />;
}

function PublicarCarregado({ dados }: { dados: DadosRodada }) {
  const r = dados.resumo;
  const [vigentes, setVigentes] = useState<Map<number, DecisaoVigente>>(dados.vigentes);
  const [extras, setExtras] = useState<Extras | null>(null);
  const [aba, setAba] = useState<Aba>("faltam");
  const [busca, setBusca] = useState("");
  const [loja, setLoja] = useState<string>("");
  const [patio, setPatio] = useState<string>("");
  const [focoId, setFocoId] = useState<number | null>(null);
  const [retomada, setRetomada] = useState<string | null>(null);
  const [salvando, setSalvando] = useState<number | null>(null);
  const ultimoMarcado = useRef<number | null>(null);
  const ultimoJaSubiEm = useRef(0);

  const chassis = useMemo(() => dados.itens.map((i) => i.chassi), [dados.itens]);

  useEffect(() => {
    Promise.all([chassisNoEstoque(chassis), itensComPublicacaoAnterior(r.id, dados.vigentes), repassesAtivosPorChassi(chassis)])
      .then(([noEstoque, republicar, repasses]) => setExtras({ noEstoque, republicar, repasses, falhou: false }))
      .catch(() => setExtras({ noEstoque: null, republicar: new Set(), repasses: new Map(), falhou: true }));
  }, [chassis, r.id, dados.vigentes]);

  // Fila: decisão completa; se o estoque respondeu, só carros ainda no estoque.
  const { fila, saiuDoEstoque } = useMemo(() => {
    const f: Linha[] = [];
    let saiu = 0;
    for (const item of [...dados.itens].sort((a, b) => a.ordem - b.ordem)) {
      const d = vigentes.get(item.id);
      if (!d || d.valor_minimo == null || d.valor_compre_por == null) continue;
      if (extras?.noEstoque && !extras.noEstoque.has(item.chassi.toUpperCase())) {
        saiu++;
        continue;
      }
      f.push({ item, decisao: d });
    }
    return { fila: f, saiuDoEstoque: saiu };
  }, [dados.itens, vigentes, extras]);

  const faltam = fila.filter((l) => !l.decisao.publicado_em);
  const lojas = [...new Set(fila.map((l) => l.item.loja_nome ?? "—"))].sort();
  const patios = [...new Set(fila.map((l) => l.item.patio ?? "—"))].sort();

  const visiveis = fila.filter((l) => {
    if (aba === "faltam" && l.decisao.publicado_em) return false;
    if (aba === "subidos" && !l.decisao.publicado_em) return false;
    if (loja && (l.item.loja_nome ?? "—") !== loja) return false;
    if (patio && (l.item.patio ?? "—") !== patio) return false;
    const q = busca.trim().toUpperCase().replace(/[^A-Z0-9 ]/g, "");
    if (q && !placaCasa(l.item.placa, q) && !(l.item.modelo ?? "").toUpperCase().includes(q)) return false;
    return true;
  });

  // Foco inicial: onde parou (localStorage) ou o primeiro que falta.
  const iniciou = useRef(false);
  useEffect(() => {
    if (iniciou.current || extras == null) return;
    iniciou.current = true;
    const salvo = Number(window.localStorage.getItem(CHAVE_RETOMAR(r.id)));
    const parou = faltam.find((l) => l.item.id === salvo);
    if (parou && parou !== faltam[0]) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- foco inicial depende do localStorage, só existe no browser
      setFocoId(parou.item.id);
      setRetomada(parou.item.placa);
    } else {
      setFocoId(faltam[0]?.item.id ?? null);
    }
  }, [extras, faltam, r.id]);

  useEffect(() => {
    if (focoId != null) window.localStorage.setItem(CHAVE_RETOMAR(r.id), String(focoId));
  }, [focoId, r.id]);

  const foco = fila.find((l) => l.item.id === focoId) ?? faltam[0] ?? null;

  const mover = useCallback(
    (delta: 1 | -1) => {
      if (visiveis.length === 0) return;
      const i = visiveis.findIndex((l) => l.item.id === foco?.item.id);
      const j = i < 0 ? 0 : Math.min(visiveis.length - 1, Math.max(0, i + delta));
      setFocoId(visiveis[j].item.id);
    },
    [visiveis, foco],
  );

  // Funções simples (não hooks): o listener de teclado é re-registrado a cada render.
  async function definirPublicado(l: Linha, publicado: boolean, avancar: boolean) {
    const anterior = l.decisao.publicado_em;
    const otimista = publicado ? new Date().toISOString() : null;
    setVigentes((m) => new Map(m).set(l.item.id, { ...l.decisao, publicado_em: otimista }));
    if (publicado && avancar) {
      const prox = faltam.find((x) => x.item.id !== l.item.id && x.item.ordem > l.item.ordem) ?? faltam.find((x) => x.item.id !== l.item.id);
      setFocoId(prox?.item.id ?? null);
    }
    setSalvando(l.item.id);
    try {
      const gravado = await marcarPublicado(l.decisao.id, publicado);
      setVigentes((m) => new Map(m).set(l.item.id, { ...l.decisao, publicado_em: gravado }));
      if (publicado) {
        ultimoMarcado.current = l.item.id;
        showInfoToast(`${l.item.placa} marcado como publicado no Auto Avaliar`, {
          duracaoMs: 5000,
          acao: { label: "Desfazer (U)", onClick: () => void desmarcar(l) },
        });
      }
    } catch (e) {
      setVigentes((m) => new Map(m).set(l.item.id, { ...l.decisao, publicado_em: anterior }));
      if (publicado && avancar) setFocoId(l.item.id);
      showErrorToast(`${e instanceof Error ? e.message : "Não salvou"}. ${l.item.placa} continua em "faltam".`);
    } finally {
      setSalvando(null);
    }
  }

  async function desmarcar(l: Linha) {
    if (ultimoMarcado.current === l.item.id) ultimoMarcado.current = null;
    await definirPublicado({ item: l.item, decisao: { ...l.decisao, publicado_em: new Date().toISOString() } }, false, false);
    setFocoId(l.item.id);
  }

  /** "Já subi" do card/Enter: um por vez, com intervalo mínimo. */
  function jaSubi(l: Linha) {
    const agora = Date.now();
    if (l.decisao.publicado_em || salvando != null || agora - ultimoJaSubiEm.current < INTERVALO_MIN_JA_SUBI_MS) return;
    ultimoJaSubiEm.current = agora;
    void definirPublicado(l, true, true);
  }

  function desfazer() {
    const id = ultimoMarcado.current;
    const l = fila.find((x) => x.item.id === id);
    if (l && l.decisao.publicado_em) void desmarcar(l);
  }

  // Cópia
  const [copiado, setCopiado] = useState<{ id: number; campo: CampoCopia } | null>(null);
  const [falhaCopiaEstado, setFalhaCopia] = useState<{ id: number; campo: CampoCopia; texto: string } | null>(null);
  const [anuncioAbertoId, setAnuncioAbertoId] = useState<number | null>(null);
  // Falha de cópia e anúncio aberto valem só para o carro em foco.
  const falhaCopia = falhaCopiaEstado && falhaCopiaEstado.id === foco?.item.id ? falhaCopiaEstado : null;
  const anuncioAberto = anuncioAbertoId != null && anuncioAbertoId === foco?.item.id;
  const anuncio = foco ? gerarAnuncioMesa(foco.item, extras?.repasses.get(foco.item.chassi.toUpperCase()) ?? null) : null;

  const textoDoCampo = useCallback(
    (l: Linha, campo: CampoCopia): string => {
      if (campo === 1) return placaParaCopia(l.item.placa);
      if (campo === 2) return valorParaCopia(l.decisao.valor_minimo ?? 0);
      if (campo === 3) return valorParaCopia(l.decisao.valor_compre_por ?? 0);
      return gerarAnuncioMesa(l.item, extras?.repasses.get(l.item.chassi.toUpperCase()) ?? null).texto;
    },
    [extras],
  );

  const copiar = useCallback(
    async (campo: CampoCopia) => {
      if (!foco) return;
      const texto = textoDoCampo(foco, campo);
      try {
        await navigator.clipboard.writeText(texto);
        setFalhaCopia(null);
        setCopiado({ id: foco.item.id, campo });
        window.setTimeout(() => setCopiado((c) => (c?.campo === campo ? null : c)), 1500);
      } catch {
        setFalhaCopia({ id: foco.item.id, campo, texto });
      }
    },
    [foco, textoDoCampo],
  );

  // Atalhos (desligados com foco em campo digitável).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey || alvoDigitavel(e.target)) return;
      const a = acaoDaTecla(e.key);
      if (!a) return;
      if (a.tipo === "ja_subi" && (e.repeat || e.target instanceof HTMLButtonElement)) return; // Enter segurado / Enter num botão = clique
      e.preventDefault();
      if (a.tipo === "copiar") void copiar(a.campo);
      else if (a.tipo === "ja_subi") {
        if (foco) jaSubi(foco);
      } else if (a.tipo === "proximo") mover(1);
      else if (a.tipo === "anterior") mover(-1);
      else desfazer();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // ─── Estados vazios ─────────────────────────────────────────────────────

  if (r.status === "cancelada") {
    return (
      <div className="space-y-4">
        <CabecalhoPasso r={r} />
        <FaixaErro mensagem="Esta rodada foi cancelada: não há o que publicar." />
      </div>
    );
  }
  if (extras == null) return <Carregando texto="Conferindo estoque e repasses…" />;
  if (fila.length === 0) {
    return (
      <div className="space-y-4">
        <CabecalhoPasso r={r} />
        <div className="rounded-xl border border-[var(--border-soft)] bg-[var(--bg-surface)] p-8 text-center">
          <p className="text-sm text-[var(--text-strong)]">
            {saiuDoEstoque > 0 ? "Todos os carros com decisão já saíram do estoque." : `Ainda não há decisões completas na ${rotuloRodada(r.numero)}.`}
          </p>
          <Link href={`/mesa/${r.numero}/upload`} className={cn(BOTAO_PRIMARIO, "mt-4")}>Subir planilha preenchida</Link>
        </div>
      </div>
    );
  }

  const total = fila.length;
  const nFaltam = faltam.length;

  return (
    <div className="space-y-4">
      <CabecalhoPasso r={r} />

      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm font-semibold text-[var(--text-strong)]" aria-live="polite">
          FALTAM {nFaltam} de {total}
        </p>
        <div className="h-2 min-w-[8rem] flex-1 overflow-hidden rounded-full bg-[var(--bg-muted)]" aria-hidden>
          <div className="h-full bg-emerald-500 transition-[width]" style={{ width: `${total ? ((total - nFaltam) / total) * 100 : 0}%` }} />
        </div>
        {saiuDoEstoque > 0 && (
          <span className="text-xs text-[var(--text-muted)]">{saiuDoEstoque} saíram do estoque (fora da fila)</span>
        )}
      </div>

      {extras?.falhou && (
        <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          Não consegui consultar estoque e repasses: a fila mostra todos os carros decididos e o anúncio sai sem IPVA/documentação.
        </p>
      )}
      {retomada && (
        <p className="flex items-center gap-2 rounded-md border border-blue-300 bg-blue-50 px-3 py-2 text-sm text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-blue-200">
          Você parou em <span className="font-mono font-semibold">{retomada}</span>.
          <button type="button" onClick={() => { setFocoId(faltam[0]?.item.id ?? null); setRetomada(null); }} className="font-semibold underline">
            Voltar ao início da fila
          </button>
          <button type="button" onClick={() => setRetomada(null)} className="ml-auto text-xs underline">Ok</button>
        </p>
      )}

      {nFaltam === 0 ? (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-8 text-center dark:border-emerald-800 dark:bg-emerald-950/30">
          <PartyPopper className="mx-auto h-8 w-8 text-emerald-600" />
          <p className="mt-2 text-base font-semibold text-emerald-900 dark:text-emerald-200">Todos os {total} carros publicados no Auto Avaliar.</p>
          <p className="mt-1 text-sm text-emerald-900/80 dark:text-emerald-200/80">
            Depois que o Auto Avaliar atualizar, baixe o VeiculosEmOferta e confira.
          </p>
          <div className="mt-4 flex justify-center gap-3">
            <Link href={`/mesa/${r.numero}/conferencia`} className={BOTAO_PRIMARIO}>Conferir com o Auto Avaliar</Link>
            <Link href="/repasses/importar" className={BOTAO_SECUNDARIO}>Importar do Auto Avaliar</Link>
          </div>
        </div>
      ) : (
        foco && (
          <CardProximo
            l={foco}
            republicar={extras?.republicar.has(foco.item.id) ?? false}
            anuncio={anuncio}
            anuncioAberto={anuncioAberto}
            onAnuncio={() => setAnuncioAbertoId(anuncioAberto ? null : foco.item.id)}
            copiado={copiado?.id === foco.item.id ? copiado.campo : null}
            falhaCopia={falhaCopia}
            salvando={salvando === foco.item.id}
            textoDoCampo={(c) => textoDoCampo(foco, c)}
            onCopiar={(c) => void copiar(c)}
            onJaSubi={() => jaSubi(foco)}
            onDesmarcar={() => void definirPublicado(foco, false, false)}
          />
        )
      )}

      <p className="text-xs text-[var(--text-muted)]">
        Atalhos: <kbd>1</kbd>–<kbd>4</kbd> copiam · <kbd>Enter</kbd> Já subi · <kbd>J</kbd>/<kbd>K</kbd> próximo/anterior · <kbd>U</kbd> desfaz
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" className="inline-flex rounded-md border border-[var(--border-base)] p-0.5">
          {(
            [
              ["faltam", `Faltam (${nFaltam})`],
              ["subidos", `Publicados no Auto Avaliar (${total - nFaltam})`],
              ["todos", `Todos (${total})`],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={aba === k}
              onClick={() => setAba(k)}
              className={cn("rounded px-3 py-1 text-xs font-medium", aba === k ? "bg-[var(--brand-700)] text-white" : "text-[var(--text-body)] hover:bg-[var(--bg-muted)]")}
            >
              {label}
            </button>
          ))}
        </div>
        {lojas.length > 1 && (
          <select value={loja} onChange={(e) => setLoja(e.target.value)} aria-label="Loja" className="rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-2 py-1 text-xs">
            <option value="">Todas as lojas</option>
            {lojas.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        )}
        {patios.length > 1 && (
          <select value={patio} onChange={(e) => setPatio(e.target.value)} aria-label="Pátio" className="rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-2 py-1 text-xs">
            <option value="">Todos os pátios</option>
            {patios.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        )}
        <label className="relative ml-auto">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-subtle)]" />
          <input
            type="search"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Placa ou modelo"
            aria-label="Buscar placa ou modelo"
            className="w-48 rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] py-1 pl-7 pr-2 text-xs"
          />
        </label>
      </div>

      <div className="overflow-x-auto rounded-xl border border-[var(--border-soft)] bg-[var(--bg-surface)]">
        <table className="w-full text-sm">
          <thead className="border-b border-[var(--border-soft)] bg-[var(--bg-muted)] text-left text-[11px] uppercase tracking-wide text-[var(--text-muted)]">
            <tr>
              <th className="w-10 px-3 py-2" aria-label="Já subi" />
              <th className="px-3 py-2 font-semibold">Placa</th>
              <th className="px-3 py-2 font-semibold">Modelo</th>
              <th className="px-3 py-2 text-right font-semibold">Mínimo</th>
              <th className="px-3 py-2 text-right font-semibold">Compre por</th>
              <th className="px-3 py-2" aria-label="Ação" />
            </tr>
          </thead>
          <tbody>
            {visiveis.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-[var(--text-muted)]">
                  {busca ? `Nenhum carro com "${busca}".` : aba === "subidos" ? "Nenhum carro marcado ainda." : "Nada aqui."}
                </td>
              </tr>
            )}
            {visiveis.map((l) => {
              const subido = l.decisao.publicado_em != null;
              const ativo = foco?.item.id === l.item.id;
              return (
                <tr key={l.item.id} className={cn("border-b border-[var(--border-soft)] last:border-0", ativo && "bg-[var(--brand-50)] dark:bg-[var(--brand-900)]/20")}>
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      checked={subido}
                      disabled={salvando === l.item.id}
                      onChange={(e) => void definirPublicado(l, e.target.checked, false)}
                      aria-label={`Já subi ${l.item.placa}`}
                      className="h-4 w-4"
                    />
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-xs font-semibold text-[var(--text-strong)]">
                    {l.item.placa}
                    {extras?.republicar.has(l.item.id) && !subido && (
                      <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 font-sans text-[11px] font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">valor mudou: subir de novo</span>
                    )}
                  </td>
                  <td className="max-w-[16rem] truncate px-3 py-2 text-xs text-[var(--text-body)]">{l.item.modelo ?? "—"}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right text-xs tabular-nums">{reaisTela(l.decisao.valor_minimo)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right text-xs tabular-nums">{reaisTela(l.decisao.valor_compre_por)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">
                    {subido && aba === "subidos" ? (
                      <button type="button" onClick={() => void definirPublicado(l, false, false)} className="text-xs font-medium text-[var(--brand-700)] underline dark:text-[var(--brand-300)]">Desmarcar</button>
                    ) : (
                      <button type="button" onClick={() => setFocoId(l.item.id)} className="text-xs font-medium text-[var(--brand-700)] underline dark:text-[var(--brand-300)]">abrir</button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const ROTULO_CAMPO: Record<CampoCopia, string> = { 1: "Placa", 2: "Mínimo", 3: "Compre por", 4: "Anúncio" };

function CardProximo({
  l,
  republicar,
  anuncio,
  anuncioAberto,
  onAnuncio,
  copiado,
  falhaCopia,
  salvando,
  textoDoCampo,
  onCopiar,
  onJaSubi,
  onDesmarcar,
}: {
  l: Linha;
  republicar: boolean;
  anuncio: { texto: string; semDadosRepasse: boolean } | null;
  anuncioAberto: boolean;
  onAnuncio: () => void;
  copiado: CampoCopia | null;
  falhaCopia: { campo: CampoCopia; texto: string } | null;
  salvando: boolean;
  textoDoCampo: (c: CampoCopia) => string;
  onCopiar: (c: CampoCopia) => void;
  onJaSubi: () => void;
  onDesmarcar: () => void;
}) {
  const subido = l.decisao.publicado_em != null;
  const mostrado: Record<CampoCopia, string> = {
    1: l.item.placa,
    2: reaisTela(l.decisao.valor_minimo),
    3: reaisTela(l.decisao.valor_compre_por),
    4: anuncio ? `${anuncio.texto.split("\n")[0]}…` : "",
  };
  return (
    <section aria-label="Próximo carro" className="rounded-xl border-2 border-[var(--brand-600)] bg-[var(--bg-surface)] p-4 shadow-sm">
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--brand-700)] dark:text-[var(--brand-300)]">{subido ? "Publicado no Auto Avaliar" : "Próximo"}</span>
        <span className="text-sm text-[var(--text-body)]">
          {l.item.modelo ?? "—"} · {l.item.ano_fabricacao ?? "—"}/{l.item.ano_modelo ?? "—"} · {l.item.km != null ? `${l.item.km.toLocaleString("pt-BR")} km` : "km —"}
        </span>
        {republicar && !subido && (
          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">valor mudou: subir de novo</span>
        )}
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {([1, 2, 3, 4] as const).map((c) => (
          <div key={c} className={cn("rounded-lg border p-2 transition", copiado === c ? "border-emerald-500" : "border-[var(--border-soft)]")}>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              <kbd className="mr-1 rounded border border-[var(--border-base)] px-1">{c}</kbd>
              {ROTULO_CAMPO[c]}
            </p>
            <div className="mt-1 flex items-center justify-between gap-2">
              <span className={cn("truncate tabular-nums text-[var(--text-strong)]", c === 1 ? "font-mono text-lg font-bold" : c === 4 ? "text-xs" : "text-lg font-bold")}>{mostrado[c]}</span>
              <button
                type="button"
                onClick={() => onCopiar(c)}
                aria-label={`Copiar ${ROTULO_CAMPO[c]}`}
                className={cn("inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium", copiado === c ? "border-emerald-500 text-emerald-700 dark:text-emerald-300" : "border-[var(--border-base)] text-[var(--text-body)] hover:bg-[var(--bg-muted)]")}
              >
                {copiado === c ? <><Check className="h-3.5 w-3.5" /> Copiado</> : <><Copy className="h-3.5 w-3.5" /> Copiar</>}
              </button>
            </div>
            {c !== 1 && c !== 4 && <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">copia: {textoDoCampo(c)}</p>}
          </div>
        ))}
      </div>

      {falhaCopia && (
        <div className="mt-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          Não consegui copiar {ROTULO_CAMPO[falhaCopia.campo]}. Selecione e use Ctrl+C:
          <textarea aria-label={`Texto de ${ROTULO_CAMPO[falhaCopia.campo]} para copiar`} readOnly value={falhaCopia.texto} onFocus={(e) => e.currentTarget.select()} rows={falhaCopia.campo === 4 ? 6 : 1} className="mt-1 w-full rounded border border-[var(--border-base)] bg-[var(--bg-surface)] p-1 font-mono text-xs text-[var(--text-strong)]" />
        </div>
      )}

      <button type="button" onClick={onAnuncio} aria-expanded={anuncioAberto} className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-[var(--text-body)]">
        <ChevronDown className={cn("h-3.5 w-3.5 transition", anuncioAberto && "rotate-180")} /> {anuncioAberto ? "Esconder anúncio" : "Ver anúncio completo"}
      </button>
      {anuncioAberto && anuncio && (
        <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-[var(--bg-muted)] p-2 text-xs text-[var(--text-body)]">{anuncio.texto}</pre>
      )}
      {anuncio?.semDadosRepasse && (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-300">
          <AlertTriangle className="h-3.5 w-3.5" /> Carro sem repasse marcado: IPVA, documentação e cautelar saem como &quot;confirme com a Mesa&quot;.
        </p>
      )}
      {l.decisao.observacao && (
        <p className="mt-2 text-xs text-[var(--text-body)]">
          <span className="font-semibold">Obs. da mesa:</span> {l.decisao.observacao}
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {subido ? (
          <button type="button" onClick={onDesmarcar} disabled={salvando} className={BOTAO_SECUNDARIO}>
            <Undo2 className="h-4 w-4" /> Desmarcar &quot;Já subi&quot;
          </button>
        ) : (
          <button type="button" onClick={onJaSubi} disabled={salvando} className={BOTAO_PRIMARIO}>
            {salvando ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : <CheckCircle2 className="h-4 w-4" />} Já subi — próximo (Enter)
          </button>
        )}
      </div>
    </section>
  );
}
