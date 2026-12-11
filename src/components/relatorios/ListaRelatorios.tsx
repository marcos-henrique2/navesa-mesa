"use client";

/**
 * /relatorios: lista dos relatórios salvos (nome, filtro, nº de carros, sem preencher, última
 * edição) com Abrir / Duplicar / Excluir (lixeira 30 dias) e a Lixeira com Restaurar.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Copy, FileSpreadsheet, Lock, RotateCcw, Search, Trash2 } from "lucide-react";
import { useInventory, nomeOuCodigo } from "@/lib/store/inventory";
import { showErrorToast, showSuccessToast } from "@/components/ui/Toast";
import { SkeletonCard } from "@/components/ui/Skeleton";
import { calcularMembros, type CarroManual } from "@/lib/relatorios/membros";
import { colunasPreenchiveis, lerDefinicao } from "@/lib/relatorios/definicao";
import { descreverFiltroSalvo } from "@/lib/relatorios/filtro-salvo";
import { nomeAutor, quandoCurto } from "@/lib/relatorios/autoria";
import type { LinhaValor } from "@/lib/relatorios/celula";
import {
  carregarNomes,
  definirCarro,
  excluirRelatorio,
  listarCarros,
  listarRelatorios,
  listarValores,
  restaurarRelatorio,
  salvarRelatorio,
  usuarioAtualId,
  type CarroManualRow,
  type RelatorioSalvoRow,
} from "@/lib/relatorios/queries";
import { BTN, BTN_PERIGO, BTN_PRIM, Dialogo, INPUT, Selo } from "./comum";

type Carga = {
  rels: RelatorioSalvoRow[];
  carros: CarroManualRow[];
  valores: LinhaValor[];
  nomes: Map<string, string>;
  meuId: string | null;
};

type Linha = {
  rel: RelatorioSalvoRow;
  filtro: string;
  modo: string;
  carros: number | null;
  semPreencher: number | null;
  ultimaEm: string;
  ultimaPor: string | null;
  erro: string | null;
};

const DIAS_LIXEIRA = 30;

export function ListaRelatorios() {
  const router = useRouter();
  const { veiculos, lojas, isHydrated } = useInventory();
  const [carga, setCarga] = useState<Carga | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [busca, setBusca] = useState("");
  const [excluindo, setExcluindo] = useState<Linha | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    setErro(null);
    try {
      const [rels, carros, valores, nomes, meuId] = await Promise.all([
        listarRelatorios(),
        listarCarros(),
        listarValores(),
        carregarNomes(),
        usuarioAtualId(),
      ]);
      setCarga({ rels, carros, valores, nomes, meuId });
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial async via Supabase (mesmo padrão da ListaRodadas)
    void carregar();
  }, [carregar]);

  const nomeLoja = useCallback((cod: number) => nomeOuCodigo(lojas, cod), [lojas]);

  const linhas = useMemo<Linha[]>(() => {
    if (!carga) return [];
    const carrosPor = new Map<string, Map<string, CarroManual>>();
    for (const c of carga.carros) {
      const m = carrosPor.get(c.relatorio_id) ?? new Map<string, CarroManual>();
      m.set(c.chassi, c);
      carrosPor.set(c.relatorio_id, m);
    }
    const valoresPor = new Map<string, LinhaValor[]>();
    for (const v of carga.valores) {
      const l = valoresPor.get(v.relatorio_id) ?? [];
      l.push(v);
      valoresPor.set(v.relatorio_id, l);
    }
    const anoRef = new Date().getFullYear();
    return carga.rels.map((rel) => {
      const leitura = lerDefinicao(rel.definicao);
      const vals = valoresPor.get(rel.id) ?? [];
      let ultimaEm = rel.atualizado_em;
      let ultimaPor = rel.atualizado_por;
      for (const v of vals) {
        if (v.atualizado_em > ultimaEm) {
          ultimaEm = v.atualizado_em;
          ultimaPor = v.atualizado_por;
        }
      }
      if (!leitura.ok) {
        return { rel, filtro: "—", modo: "", carros: null, semPreencher: null, ultimaEm, ultimaPor, erro: leitura.erro };
      }
      const { def, filtro } = leitura;
      const filtroTxt = filtro.ok ? descreverFiltroSalvo(filtro.filtro, nomeLoja) : `Filtro com erro: ${filtro.erro}`;
      if (!isHydrated) {
        return { rel, filtro: filtroTxt, modo: def.modo, carros: null, semPreencher: null, ultimaEm, ultimaPor, erro: filtro.ok ? null : filtro.erro };
      }
      const comValor = new Set<string>();
      const preenchido = new Set<string>();
      for (const v of vals) {
        if (v.valor_num != null || v.valor_texto != null) {
          comValor.add(v.chassi);
          preenchido.add(`${v.chassi}|${v.coluna_id}`);
        }
      }
      const { membros } = calcularMembros({
        veiculos,
        modo: def.modo,
        filtro: filtro.ok ? filtro.filtro : null,
        apoio: { anoRef },
        manuais: carrosPor.get(rel.id) ?? new Map(),
        chassisComValor: comValor,
      });
      const moedas = colunasPreenchiveis(def).filter((c) => c.formato === "moeda");
      const semPreencher = moedas.length
        ? membros.filter((m) => moedas.some((c) => !preenchido.has(`${m.veiculo.chassi}|${c.id}`))).length
        : 0;
      return {
        rel,
        filtro: filtroTxt,
        modo: def.modo,
        carros: membros.length,
        semPreencher,
        ultimaEm,
        ultimaPor,
        erro: filtro.ok ? null : filtro.erro,
      };
    });
  }, [carga, veiculos, isHydrated, nomeLoja]);

  const termo = busca.trim().toLowerCase();
  const ativos = linhas.filter((l) => !l.rel.excluido_em && (!termo || l.rel.nome.toLowerCase().includes(termo)));
  const lixeira = linhas.filter((l) => l.rel.excluido_em);
  const ctx = { meuId: carga?.meuId ?? null, nomes: carga?.nomes ?? new Map<string, string>() };

  async function duplicar(l: Linha) {
    const leitura = lerDefinicao(l.rel.definicao);
    if (!leitura.ok) {
      showErrorToast(`Não dá para duplicar: ${leitura.erro}`);
      return;
    }
    setOcupado(true);
    try {
      const nomesUsados = new Set(linhas.map((x) => x.rel.nome.trim().toLowerCase()));
      let nome = `${l.rel.nome} (cópia)`;
      for (let i = 2; nomesUsados.has(nome.toLowerCase()); i++) nome = `${l.rel.nome} (cópia ${i})`;
      const r = await salvarRelatorio({ chave_idempotencia: crypto.randomUUID(), nome, definicao: leitura.def, privado: l.rel.privado });
      const novoId = r.relatorio.id;
      for (const c of carga?.carros ?? []) {
        if (c.relatorio_id === l.rel.id) await definirCarro(novoId, c.chassi, c.acao, c.placa);
      }
      showSuccessToast(`"${nome}" criado. Os valores preenchidos não são copiados.`);
      router.push(`/relatorios/${novoId}`);
    } catch (e) {
      showErrorToast(e instanceof Error ? e.message : String(e));
    } finally {
      setOcupado(false);
    }
  }

  async function confirmarExcluir() {
    if (!excluindo) return;
    setOcupado(true);
    try {
      await excluirRelatorio(excluindo.rel.id);
      showSuccessToast(`"${excluindo.rel.nome}" foi para a lixeira (${DIAS_LIXEIRA} dias).`);
      setExcluindo(null);
      await carregar();
    } catch (e) {
      showErrorToast(e instanceof Error ? e.message : String(e));
    } finally {
      setOcupado(false);
    }
  }

  async function restaurar(l: Linha) {
    setOcupado(true);
    try {
      await restaurarRelatorio(l.rel.id);
      showSuccessToast(`"${l.rel.nome}" restaurado.`);
      await carregar();
    } catch (e) {
      showErrorToast(e instanceof Error ? e.message : String(e));
    } finally {
      setOcupado(false);
    }
  }

  if (erro) {
    return (
      <div className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
        <p>{erro}</p>
        <button type="button" className={`${BTN} mt-3`} onClick={() => void carregar()}>
          Tentar de novo
        </button>
      </div>
    );
  }
  if (!carga) return <SkeletonCard />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
          <input className={`${INPUT} pl-9`} placeholder="Buscar relatório" value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Buscar relatório" />
        </div>
        <Link href="/veiculos" className={BTN_PRIM}>
          <FileSpreadsheet className="h-4 w-4" /> Novo relatório (no Estoque)
        </Link>
      </div>

      {carga.rels.filter((r) => !r.excluido_em).length === 0 ? (
        <div className="rounded-lg border border-dashed border-[var(--border-base)] p-8 text-center">
          <p className="font-semibold text-[var(--text-strong)]">Nenhum relatório salvo ainda</p>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            No Estoque, filtre os carros (ex.: Pátio = AEROPORTO), abra <b>Relatório customizado</b>, escolha as colunas e clique em{" "}
            <b>Salvar como relatório</b>.
          </p>
          <Link href="/veiculos" className={`${BTN} mt-4`}>
            Ir para o Estoque
          </Link>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-[var(--border-soft)]">
          <table className="w-full text-sm">
            <thead className="bg-[var(--bg-muted)] text-left text-xs uppercase tracking-wide text-[var(--text-muted)]">
              <tr>
                <th className="px-3 py-2">Relatório</th>
                <th className="px-3 py-2 text-right">Carros</th>
                <th className="px-3 py-2 text-right" title='"Sem preencher" = carros com alguma coluna de moeda vazia'>
                  Sem preencher
                </th>
                <th className="px-3 py-2">Última edição</th>
                <th className="px-3 py-2 text-right">Ações</th>
              </tr>
            </thead>
            <tbody>
              {ativos.map((l) => (
                <tr key={l.rel.id} className="border-t border-[var(--border-soft)] hover:bg-[var(--bg-muted)]/50">
                  <td className="px-3 py-2">
                    <Link href={`/relatorios/${l.rel.id}`} className="font-semibold text-[var(--text-strong)] hover:underline">
                      {l.rel.nome}
                    </Link>
                    {l.rel.privado && (
                      <span className="ml-2 inline-flex items-center gap-1 text-xs text-[var(--text-muted)]" title="Só você vê">
                        <Lock className="h-3 w-3" /> privado
                      </span>
                    )}
                    <div className="text-xs text-[var(--text-muted)]">
                      {l.filtro} · {l.modo === "fixo" ? "lista fixa" : "automático"}
                    </div>
                    {l.erro && <div className="text-xs text-red-600">{l.erro}</div>}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{l.carros ?? "…"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {l.semPreencher == null ? "…" : l.semPreencher > 0 ? <Selo tom="ambar">{l.semPreencher}</Selo> : "0"}
                  </td>
                  <td className="px-3 py-2 text-xs text-[var(--text-muted)]">
                    {quandoCurto(l.ultimaEm)} · {nomeAutor(l.ultimaPor, ctx)}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-1.5">
                      <Link href={`/relatorios/${l.rel.id}`} className={BTN}>
                        Abrir
                      </Link>
                      <button type="button" className={BTN} disabled={ocupado} onClick={() => void duplicar(l)} title="Duplicar (sem os valores preenchidos)">
                        <Copy className="h-3.5 w-3.5" /> Duplicar
                      </button>
                      <button type="button" className={BTN} disabled={ocupado} onClick={() => setExcluindo(l)} title="Mandar para a lixeira">
                        <Trash2 className="h-3.5 w-3.5" /> Excluir
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {ativos.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center text-sm text-[var(--text-muted)]">
                    Nenhum relatório com esse nome.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {lixeira.length > 0 && (
        <details className="rounded-lg border border-[var(--border-soft)] p-3">
          <summary className="cursor-pointer text-sm font-semibold text-[var(--text-strong)]">Lixeira ({lixeira.length})</summary>
          <p className="mt-1 text-xs text-[var(--text-muted)]">Relatórios excluídos ficam {DIAS_LIXEIRA} dias aqui e depois são apagados de vez.</p>
          <ul className="mt-2 divide-y divide-[var(--border-soft)]">
            {lixeira.map((l) => (
              <li key={l.rel.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span>
                  {l.rel.nome}
                  <span className="ml-2 text-xs text-[var(--text-muted)]">
                    excluído {l.rel.excluido_em ? quandoCurto(l.rel.excluido_em) : ""} por {nomeAutor(l.rel.excluido_por, ctx)}
                  </span>
                </span>
                <button type="button" className={BTN} disabled={ocupado} onClick={() => void restaurar(l)}>
                  <RotateCcw className="h-3.5 w-3.5" /> Restaurar
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {excluindo && (
        <Dialogo
          titulo={`Excluir "${excluindo.rel.nome}"?`}
          onFechar={() => setExcluindo(null)}
          rodape={
            <>
              <button type="button" className={BTN} onClick={() => setExcluindo(null)}>
                Cancelar
              </button>
              <button type="button" className={BTN_PERIGO} disabled={ocupado} onClick={() => void confirmarExcluir()}>
                Excluir
              </button>
            </>
          }
        >
          <p className="text-sm text-[var(--text-body)]">
            {excluindo.carros ?? "?"} carros. O relatório vai para a lixeira por {DIAS_LIXEIRA} dias e pode ser restaurado. Os carros, custos e
            valores preenchidos não são apagados.
          </p>
        </Dialogo>
      )}
    </div>
  );
}
