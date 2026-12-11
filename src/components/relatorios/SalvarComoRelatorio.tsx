"use client";

/**
 * Passo "Salvar como relatório…" dentro do modal do Relatório customizado (Estoque).
 * Nada é exportado: grava a definição (relatorio_salvar) e abre o relatório.
 * Mockup aprovado: docs/mockups/relatorios-salvos.html (passo 1).
 */

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Save } from "lucide-react";
import { useInventory, nomeOuCodigo } from "@/lib/store/inventory";
import { filtrarEstoque } from "@/lib/inventory/filtrar-estoque";
import type { VeiculoParsed } from "@/lib/parsers/tipos-nbs";
import type { ColunaKey } from "@/lib/export/colunas-estoque";
import type { ColunaBranco } from "@/lib/export/colunas-branco";
import { descreverFiltroSalvo, filtroSalvoParaFiltrosEstoque, type FiltroSalvo } from "@/lib/relatorios/filtro-salvo";
import {
  criarDefinicao,
  rotuloColuna,
  sugerirFormato,
  validarEdicaoColunas,
  LIMITE_NOME,
  type ModoRelatorio,
} from "@/lib/relatorios/definicao";
import { definirCarro, salvarRelatorio } from "@/lib/relatorios/queries";
import { showErrorToast, showSuccessToast } from "@/components/ui/Toast";
import { EditorFiltroSalvo, opcoesDoEstoque } from "./EditorFiltroSalvo";
import { BTN, BTN_PRIM, INPUT } from "./comum";

const novoId = () => crypto.randomUUID();

/** Executa `fn` em lotes de `n` em paralelo (inclusões da lista fixa). */
async function emLotes<T>(itens: readonly T[], n: number, fn: (x: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < itens.length; i += n) await Promise.all(itens.slice(i, i + n).map(fn));
}

export function SalvarComoRelatorio({
  colunasCatalogo,
  ordem,
  colunasBranco,
  filtroInicial,
  naoSalvos,
  veiculosTela,
  onVoltar,
}: {
  colunasCatalogo: readonly ColunaKey[];
  /** Tokens "col:<key>" / "branco:<i>" (índice entre as brancas com nome). */
  ordem: readonly string[];
  colunasBranco: readonly ColunaBranco[];
  filtroInicial: FiltroSalvo;
  naoSalvos: readonly string[];
  veiculosTela: readonly VeiculoParsed[];
  onVoltar: () => void;
}) {
  const router = useRouter();
  const { veiculos, lojas } = useInventory();
  const [nome, setNome] = useState("");
  const [modo, setModo] = useState<ModoRelatorio>("automatico");
  const [visivel, setVisivel] = useState(true);
  const [filtro, setFiltro] = useState<FiltroSalvo>(filtroInicial);
  const [ajustando, setAjustando] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [chave] = useState(novoId);

  const nomeLoja = (c: number) => nomeOuCodigo(lojas, c);
  const opcoes = useMemo(() => opcoesDoEstoque(veiculos, (c) => nomeOuCodigo(lojas, c)), [veiculos, lojas]);
  const qtdAuto = useMemo(
    () => filtrarEstoque(veiculos, filtroSalvoParaFiltrosEstoque(filtro), { anoRef: new Date().getFullYear() }).length,
    [veiculos, filtro],
  );

  const nomeados = colunasBranco.filter((c) => c.nome.trim() !== "");
  const def = useMemo(
    () =>
      criarDefinicao({
        colunasCatalogo,
        preenchiveis: nomeados.map((c) => ({ label: c.nome.trim(), formato: c.formato ?? sugerirFormato(c.nome) })),
        ordem: ordem.map((t) => (t.startsWith("branco:") ? `pre:${t.slice(7)}` : t)),
        filtro,
        modo,
        gerarId: novoId,
      }),
    // nomeados é derivado de colunasBranco
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [colunasCatalogo, colunasBranco, ordem, filtro, modo],
  );
  const errosDef = validarEdicaoColunas(null, def);
  const nomeOk = nome.trim().length >= 1 && nome.trim().length <= LIMITE_NOME;
  const cats = def.colunas.filter((c) => c.tipo === "catalogo");
  const prs = def.colunas.filter((c) => c.tipo === "preenchivel");

  async function salvar() {
    if (!nomeOk || errosDef.length || salvando) return;
    setSalvando(true);
    setErro(null);
    try {
      const r = await salvarRelatorio({ chave_idempotencia: chave, nome: nome.trim(), definicao: def, privado: !visivel });
      const id = r.relatorio.id;
      if (modo === "fixo") {
        await emLotes(veiculosTela, 8, (v) => definirCarro(id, v.chassi, "incluir", v.placa));
      }
      showSuccessToast(`Relatório "${nome.trim()}" salvo`);
      router.push(`/relatorios/${id}`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Não consegui salvar o relatório.";
      setErro(msg);
      showErrorToast(msg);
      setSalvando(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-5 overflow-y-auto pr-1">
        <label className="block text-sm font-medium text-[var(--text-strong)]">
          Nome do relatório
          <input
            className={`${INPUT} mt-1`}
            value={nome}
            maxLength={LIMITE_NOME}
            autoFocus
            placeholder="Ex.: Pátio Aeroporto"
            onChange={(e) => setNome(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void salvar();
            }}
          />
          <span className="mt-1 block text-xs font-normal text-[var(--text-muted)]">
            Aparece em Relatórios. Nome igual a outro relatório não é aceito.
          </span>
        </label>

        <section>
          <h3 className="mb-1 text-sm font-semibold text-[var(--text-strong)]">Quais carros</h3>
          <div className="rounded-md bg-[var(--bg-muted)] px-3 py-2 text-xs text-[var(--text-body)]">
            Filtro: <strong>{descreverFiltroSalvo(filtro, nomeLoja)}</strong> · hoje {qtdAuto} carro{qtdAuto === 1 ? "" : "s"}
            <button type="button" className="ml-2 text-[var(--brand-700)] underline" onClick={() => setAjustando((v) => !v)}>
              {ajustando ? "Fechar ajuste" : "Ajustar filtro (ex.: juntar pátios)"}
            </button>
            {naoSalvos.length > 0 && (
              <p className="mt-1 text-amber-700 dark:text-amber-400">
                Não vão junto (o relatório não salva estes filtros da tela): {naoSalvos.join(", ")}.
              </p>
            )}
          </div>
          {ajustando && (
            <div className="mt-2">
              <EditorFiltroSalvo filtro={filtro} onChange={setFiltro} opcoes={opcoes} />
            </div>
          )}
          <div className="mt-2 space-y-2">
            <label className="flex cursor-pointer items-start gap-2 text-sm">
              <input type="radio" name="modo" className="mt-1 accent-[var(--brand-700)]" checked={modo === "automatico"} onChange={() => setModo("automatico")} />
              <span>
                <strong>Automático: seguir o filtro</strong> (recomendado)
                <span className="block text-xs text-[var(--text-muted)]">
                  Carro que entra aparece sozinho com selo &quot;novo&quot;; carro que sai vai para &quot;Saíram&quot;. Dá para adicionar carros à mão.
                </span>
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-2 text-sm">
              <input type="radio" name="modo" className="mt-1 accent-[var(--brand-700)]" checked={modo === "fixo"} onChange={() => setModo("fixo")} />
              <span>
                <strong>Lista fixa: só estes {veiculosTela.length} carros</strong> (os da tela agora)
                <span className="block text-xs text-[var(--text-muted)]">Carro novo não entra sozinho. Dá para trocar depois.</span>
              </span>
            </label>
          </div>
        </section>

        <section>
          <h3 className="mb-1 text-sm font-semibold text-[var(--text-strong)]">Colunas</h3>
          <p className="text-xs text-[var(--text-body)]">
            {cats.length} do estoque (atualizam sozinhas): {cats.map(rotuloColuna).join(", ")}.
          </p>
          <p className="mt-1 text-xs text-[var(--text-body)]">
            {prs.length} preenchíve{prs.length === 1 ? "l" : "is"}
            {prs.length > 0 && ": "}
            {prs.map((c) => (c.tipo === "preenchivel" ? `${c.label} (${c.formato === "moeda" ? "moeda" : c.formato === "numero" ? "número" : "texto"})` : "")).join(" · ")}
            . Loja vai em 1º e Placa em 2º. Dá para mudar depois em &quot;Editar colunas&quot;.
          </p>
          {prs.length === 0 && (
            <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
              Sem colunas para preencher: volte e adicione colunas em branco (ex.: Valor mínimo, Compre já).
            </p>
          )}
          {errosDef.map((e) => (
            <p key={e} className="mt-1 text-xs text-red-700 dark:text-red-400">{e}</p>
          ))}
        </section>

        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-[var(--brand-700)]" checked={visivel} onChange={(e) => setVisivel(e.target.checked)} />
          Visível para os outros admins (podem ver e preencher)
        </label>
        {erro && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{erro}</p>}
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
        <span className="mr-auto text-xs text-[var(--text-muted)]">Nada é exportado. Você vai para o relatório salvo.</span>
        <button type="button" className={BTN} onClick={onVoltar} disabled={salvando}>
          <ArrowLeft className="h-4 w-4" /> Voltar às colunas
        </button>
        <button type="button" className={BTN_PRIM} onClick={salvar} disabled={!nomeOk || errosDef.length > 0 || salvando}>
          <Save className="h-4 w-4" /> {salvando ? "Salvando…" : "Salvar e abrir"}
        </button>
      </div>
    </div>
  );
}
