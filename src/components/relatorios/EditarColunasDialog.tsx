"use client";

/**
 * Editar colunas de um relatório salvo. Vale para todo mundo. Renomear não apaga valores; o tipo
 * trava quando a coluna já tem valor; Remover = arquivar (os valores ficam guardados e dá para
 * restaurar). Placa é obrigatória (travada); Loja é opcional e, se estiver, fica em 1º.
 */

import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Archive, Plus, RotateCcw, X } from "lucide-react";
import { COLUNAS_ESTOQUE, colunasOferecidas, type ColunaKey } from "@/lib/export/colunas-estoque";
import { useEhAdmin } from "@/lib/hooks/useEhAdmin";
import {
  LIMITE_LABEL,
  LIMITE_PREENCHIVEIS,
  colunasPreenchiveis,
  ordenarColunasFixas,
  rotuloColuna,
  trocarFormato,
  validarEdicaoColunas,
  type AvisoColuna,
  type ColunaPreenchivelSalva,
  type ColunaSalva,
  type DefinicaoRelatorio,
  type FormatoPreenchivel,
  type RefAviso,
} from "@/lib/relatorios/definicao";
import { BTN, BTN_PRIM, Dialogo, INPUT } from "./comum";

/** Não sobem/descem: Loja (opcional, sempre 1ª) e Placa (obrigatória, logo depois). */
const NO_INICIO: readonly string[] = ["loja", "placa"];
const ehInicio = (c: ColunaSalva) => c.tipo === "catalogo" && NO_INICIO.includes(c.key);
const FORMATOS: { v: FormatoPreenchivel; l: string }[] = [
  { v: "moeda", l: "Moeda" },
  { v: "numero", l: "Número" },
  { v: "texto", l: "Texto" },
];

const chaveRef = (r: RefAviso) => (r.tipo === "catalogo" ? `c:${r.key}` : `p:${r.id}`);

export function EditarColunasDialog({
  nome,
  def,
  temValor,
  onFechar,
  onSalvar,
}: {
  nome: string;
  def: DefinicaoRelatorio;
  temValor: (colunaId: string) => boolean;
  onFechar: () => void;
  onSalvar: (def: DefinicaoRelatorio) => Promise<void>;
}) {
  // Sempre na ordem final (Loja?, Placa, resto): o que aparece aqui = o que vai ser salvo.
  const [cols, setCols] = useState<ColunaSalva[]>(() => ordenarColunasFixas(def.colunas));
  const [mostrarUltima, setMostrarUltima] = useState(def.mostrarUltimaAlteracao !== false);
  const [novaCat, setNovaCat] = useState<string>("");
  const [salvando, setSalvando] = useState(false);
  const { ehAdmin } = useEhAdmin();

  const depois: DefinicaoRelatorio = useMemo(
    () => ({ ...def, colunas: ordenarColunasFixas(cols), mostrarUltimaAlteracao: mostrarUltima }),
    [def, cols, mostrarUltima],
  );
  const erros = useMemo(() => validarEdicaoColunas(def, depois, temValor), [def, depois, temValor]);
  const ativasPre = colunasPreenchiveis(depois).length;
  const arquivadas = colunasPreenchiveis(depois, true).filter((c) => c.arquivada);
  const visiveis = cols.filter((c) => c.tipo === "catalogo" || !c.arquivada);
  const qtdInicio = visiveis.filter(ehInicio).length;
  const keysUsadas = new Set(cols.filter((c) => c.tipo === "catalogo").map((c) => (c as { key: string }).key));
  // Colunas só de admin (RENAVAM, 066) só são oferecidas a admin.
  const catalogoLivre = colunasOferecidas(ehAdmin).filter((c) => !keysUsadas.has(c.key));

  // Referências possíveis para avisos: colunas de moeda (do estoque ou preenchíveis).
  const refsMoeda: { ref: RefAviso; label: string }[] = [
    ...cols
      .filter((c): c is Extract<ColunaSalva, { tipo: "catalogo" }> => c.tipo === "catalogo")
      .filter((c) => COLUNAS_ESTOQUE.find((x) => x.key === c.key)?.formato === "moeda")
      .map((c) => ({ ref: { tipo: "catalogo", key: c.key } as RefAviso, label: rotuloColuna(c) })),
    ...colunasPreenchiveis(depois)
      .filter((c) => c.formato === "moeda")
      .map((c) => ({ ref: { tipo: "preenchivel", id: c.id } as RefAviso, label: c.label })),
  ];

  function mover(i: number, d: -1 | 1) {
    const vis = visiveis;
    const a = vis[i], b = vis[i + d];
    if (!a || !b) return;
    if (ehInicio(a) || ehInicio(b)) return;
    setCols((cs) => {
      const out = [...cs];
      const ia = out.indexOf(a), ib = out.indexOf(b);
      out[ia] = b;
      out[ib] = a;
      return out;
    });
  }

  function patchPre(id: string, patch: Partial<ColunaPreenchivelSalva>) {
    setCols((cs) => cs.map((c) => (c.tipo === "preenchivel" && c.id === id ? { ...c, ...patch } : c)));
  }

  function mudarFormato(id: string, f: FormatoPreenchivel) {
    const r = trocarFormato(cols, id, f, temValor(id), () => crypto.randomUUID());
    if (r) setCols(r);
  }

  function alternarAviso(c: ColunaPreenchivelSalva, ref: RefAviso) {
    const atual = c.avisos ?? [];
    const k = chaveRef(ref);
    const tem = atual.some((a) => chaveRef(a.ref) === k);
    const novos: AvisoColuna[] = tem ? atual.filter((a) => chaveRef(a.ref) !== k) : [...atual, { tipo: "abaixo_de", ref }];
    patchPre(c.id, { avisos: novos.length ? novos : undefined });
  }

  async function salvar() {
    setSalvando(true);
    try {
      await onSalvar(depois);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Dialogo
      titulo={`Editar colunas · ${nome}`}
      subtitulo="Vale para todo mundo que usa este relatório. Renomear não apaga nada."
      onFechar={onFechar}
      largura="max-w-3xl"
      rodape={
        <>
          {erros.length > 0 && <span className="mr-auto text-xs text-red-600">{erros[0]}</span>}
          <button type="button" className={BTN} onClick={onFechar}>
            Cancelar
          </button>
          <button type="button" className={BTN_PRIM} disabled={salvando || erros.length > 0} onClick={() => void salvar()}>
            {salvando ? "Salvando…" : "Salvar colunas"}
          </button>
        </>
      }
    >
      <p className="mb-2 text-xs text-[var(--text-muted)]">
        Preenchíveis: {ativasPre}/{LIMITE_PREENCHIVEIS}. Ordem aqui = ordem na tela e no Excel.
      </p>
      <ul className="space-y-1.5">
        {visiveis.map((c, i) => {
          const inicio = ehInicio(c);
          const travada = c.tipo === "catalogo" && c.key === "placa";
          return (
            <li key={c.tipo === "catalogo" ? `c:${c.key}` : `p:${c.id}`} className="rounded-md border border-[var(--border-soft)] p-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex flex-col">
                  <button type="button" aria-label="Subir" disabled={inicio || i <= qtdInicio} onClick={() => mover(i, -1)} className="disabled:opacity-30">
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button type="button" aria-label="Descer" disabled={inicio || i === visiveis.length - 1} onClick={() => mover(i, 1)} className="disabled:opacity-30">
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                </div>
                {c.tipo === "catalogo" ? (
                  <>
                    <span className="flex-1 text-sm">
                      {rotuloColuna(c)} <span className="text-xs text-[var(--text-muted)]">(do estoque{travada ? ", obrigatória" : c.key === "loja" ? ", sempre 1ª" : ""})</span>
                    </span>
                    {!travada && (
                      <button type="button" className={BTN} onClick={() => setCols((cs) => cs.filter((x) => x !== c))} aria-label={`Tirar ${rotuloColuna(c)}`}>
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <input
                      className={`${INPUT} max-w-xs flex-1 bg-amber-50 dark:bg-amber-950/30`}
                      value={c.label}
                      maxLength={LIMITE_LABEL}
                      onChange={(e) => patchPre(c.id, { label: e.target.value })}
                      aria-label="Nome da coluna"
                    />
                    <select
                      className="rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-2 py-1.5 text-sm disabled:opacity-60"
                      value={c.formato}
                      disabled={temValor(c.id)}
                      title={temValor(c.id) ? "Já tem valores: o tipo não muda" : "Tipo da coluna"}
                      onChange={(e) => mudarFormato(c.id, e.target.value as FormatoPreenchivel)}
                    >
                      {FORMATOS.map((f) => (
                        <option key={f.v} value={f.v}>
                          {f.l}
                        </option>
                      ))}
                    </select>
                    <button type="button" className={BTN} onClick={() => patchPre(c.id, { arquivada: true })} title="Remover (fica arquivada com os valores)">
                      <Archive className="h-3.5 w-3.5" /> Remover
                    </button>
                  </>
                )}
              </div>
              {c.tipo === "preenchivel" && c.formato === "moeda" && refsMoeda.some((r) => !(r.ref.tipo === "preenchivel" && r.ref.id === c.id)) && (
                <div className="mt-1.5 flex flex-wrap items-center gap-2 pl-6 text-xs text-[var(--text-muted)]">
                  Avisar se ficar abaixo de:
                  {refsMoeda
                    .filter((r) => !(r.ref.tipo === "preenchivel" && r.ref.id === c.id))
                    .map((r) => (
                      <label key={chaveRef(r.ref)} className="inline-flex items-center gap-1">
                        <input type="checkbox" checked={(c.avisos ?? []).some((a) => chaveRef(a.ref) === chaveRef(r.ref))} onChange={() => alternarAviso(c, r.ref)} />
                        {r.label}
                      </label>
                    ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          className={BTN}
          disabled={ativasPre >= LIMITE_PREENCHIVEIS}
          onClick={() => setCols((cs) => [...cs, { tipo: "preenchivel", id: crypto.randomUUID(), label: `Coluna ${ativasPre + 1}`, formato: "moeda" }])}
        >
          <Plus className="h-3.5 w-3.5" /> Adicionar coluna preenchível
        </button>
        <select className="rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-2 py-1.5 text-sm" value={novaCat} onChange={(e) => setNovaCat(e.target.value)} aria-label="Coluna do estoque">
          <option value="">Coluna do estoque…</option>
          {catalogoLivre.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className={BTN}
          disabled={!novaCat}
          onClick={() => {
            setCols((cs) => ordenarColunasFixas([...cs, { tipo: "catalogo", key: novaCat as ColunaKey }]));
            setNovaCat("");
          }}
        >
          <Plus className="h-3.5 w-3.5" /> Adicionar
        </button>
      </div>

      {arquivadas.length > 0 && (
        <div className="mt-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">Removidas (valores guardados)</h3>
          <ul className="mt-1 space-y-1">
            {arquivadas.map((c) => (
              <li key={c.id} className="flex items-center justify-between text-sm">
                <span>
                  {c.label} <span className="text-xs text-[var(--text-muted)]">({c.formato})</span>
                </span>
                <button type="button" className={BTN} disabled={ativasPre >= LIMITE_PREENCHIVEIS} onClick={() => patchPre(c.id, { arquivada: false })}>
                  <RotateCcw className="h-3.5 w-3.5" /> Restaurar
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <label className="mt-4 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={mostrarUltima} onChange={(e) => setMostrarUltima(e.target.checked)} />
        Mostrar coluna &quot;Última alteração&quot;
      </label>
    </Dialogo>
  );
}
