"use client";

/** Diálogos da grade: Adicionar carro, Alterar filtro/modo/nome, Importar avaliações AA, Imprimir. */

import { useMemo, useState } from "react";
import { Upload } from "lucide-react";
import { normalizarPlaca, placaCasa } from "@/lib/utils/placa";
import type { VeiculoParsed } from "@/lib/parsers/tipos-nbs";
import { filtrarEstoque } from "@/lib/inventory/filtrar-estoque";
import { filtroSalvoParaFiltrosEstoque, type FiltroSalvo } from "@/lib/relatorios/filtro-salvo";
import { LIMITE_NOME, type ModoRelatorio } from "@/lib/relatorios/definicao";
import type { AvaliacaoAA } from "@/lib/aa/custo-aa";
import type { LinhaAA, ResumoImportAA } from "@/lib/aa/parser-avaliacoes";
import { importarAvaliacoesAAEmLotes } from "@/lib/relatorios/queries";
import { showErrorToast, showSuccessToast } from "@/components/ui/Toast";
import { EditorFiltroSalvo, type OpcoesFiltro } from "./EditorFiltroSalvo";
import { BTN, BTN_PRIM, Dialogo, INPUT } from "./comum";

// ─── Adicionar carro ─────────────────────────────────────────────────────────

export function AdicionarCarroDialog({
  veiculos,
  nomeLoja,
  estado,
  onAdicionar,
  onFechar,
}: {
  veiculos: readonly VeiculoParsed[];
  nomeLoja: (cod: number) => string;
  /** chassi → "filtro" | "manual" (já está) */
  estado: (chassi: string) => "filtro" | "manual" | null;
  onAdicionar: (v: VeiculoParsed) => Promise<void>;
  onFechar: () => void;
}) {
  const [q, setQ] = useState("");
  const [ocupado, setOcupado] = useState<string | null>(null);
  const termo = q.trim();
  const achados = useMemo(() => {
    if (termo.length < 3) return [];
    const placa = normalizarPlaca(termo);
    const t = termo.toLowerCase();
    return veiculos
      .filter(
        (v) =>
          (placa !== "" && placaCasa(v.placa, placa)) ||
          v.chassi.toLowerCase().includes(t) ||
          (v.modelo ?? "").toLowerCase().includes(t),
      )
      .slice(0, 30);
  }, [veiculos, termo]);

  return (
    <Dialogo titulo="Adicionar carro" subtitulo="Busca no estoque inteiro (todas as lojas e pátios). Entra com selo “manual” e pode ser removido." onFechar={onFechar}>
      <input autoFocus className={INPUT} placeholder="Placa (com ou sem hífen), chassi ou modelo" value={q} onChange={(e) => setQ(e.target.value)} />
      <p className="mt-1 text-xs text-[var(--text-muted)]">Digite 3+ letras.</p>
      <ul className="mt-3 divide-y divide-[var(--border-soft)]">
        {achados.map((v) => {
          const st = estado(v.chassi);
          return (
            <li key={v.chassi} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span>
                <b>{v.placa || v.chassi}</b> {v.modelo} {v.ano_modelo ?? ""}
                <span className="ml-1 text-xs text-[var(--text-muted)]">
                  · {nomeLoja(v.cod_empresa)} · pátio {v.patio} · {v.dias_patio ?? "?"} dias
                </span>
              </span>
              {st ? (
                <span className="text-xs text-[var(--text-muted)]">já está{st === "manual" ? " (manual)" : ""}</span>
              ) : (
                <button
                  type="button"
                  className={BTN_PRIM}
                  disabled={ocupado != null}
                  onClick={async () => {
                    setOcupado(v.chassi);
                    try {
                      await onAdicionar(v);
                    } finally {
                      setOcupado(null);
                    }
                  }}
                >
                  {ocupado === v.chassi ? "…" : "Adicionar"}
                </button>
              )}
            </li>
          );
        })}
        {termo.length >= 3 && achados.length === 0 && (
          <li className="py-3 text-sm text-[var(--text-muted)]">Sem resultado. O carro precisa estar no estoque do NBS.</li>
        )}
      </ul>
    </Dialogo>
  );
}

// ─── Configurar (nome, filtro, modo, visibilidade) ───────────────────────────

export function ConfigurarRelatorioDialog({
  nome: nomeInicial,
  filtro: filtroInicial,
  modo: modoInicial,
  privado: privadoInicial,
  opcoes,
  veiculos,
  onSalvar,
  onFechar,
}: {
  nome: string;
  filtro: FiltroSalvo;
  modo: ModoRelatorio;
  privado: boolean;
  opcoes: OpcoesFiltro;
  veiculos: readonly VeiculoParsed[];
  onSalvar: (p: { nome: string; filtro: FiltroSalvo; modo: ModoRelatorio; privado: boolean }) => Promise<void>;
  onFechar: () => void;
}) {
  const [nome, setNome] = useState(nomeInicial);
  const [filtro, setFiltro] = useState(filtroInicial);
  const [modo, setModo] = useState(modoInicial);
  const [visivel, setVisivel] = useState(!privadoInicial);
  const [salvando, setSalvando] = useState(false);
  const qtd = useMemo(
    () => filtrarEstoque(veiculos, filtroSalvoParaFiltrosEstoque(filtro), { anoRef: new Date().getFullYear() }).length,
    [veiculos, filtro],
  );
  const nomeOk = nome.trim().length > 0 && nome.trim().length <= LIMITE_NOME;

  return (
    <Dialogo
      titulo="Alterar filtro e configurações"
      onFechar={onFechar}
      rodape={
        <>
          <button type="button" className={BTN} onClick={onFechar}>
            Cancelar
          </button>
          <button
            type="button"
            className={BTN_PRIM}
            disabled={!nomeOk || salvando}
            onClick={async () => {
              setSalvando(true);
              try {
                await onSalvar({ nome: nome.trim(), filtro, modo, privado: !visivel });
              } finally {
                setSalvando(false);
              }
            }}
          >
            {salvando ? "Salvando…" : "Salvar"}
          </button>
        </>
      }
    >
      <label className="block text-sm font-medium">
        Nome
        <input className={`${INPUT} mt-1`} value={nome} maxLength={LIMITE_NOME} onChange={(e) => setNome(e.target.value)} />
      </label>
      <div className="mt-4">
        <div className="text-sm font-medium">Filtro · hoje {qtd} carros</div>
        <EditorFiltroSalvo filtro={filtro} onChange={setFiltro} opcoes={opcoes} />
      </div>
      <fieldset className="mt-4 space-y-1 text-sm">
        <legend className="font-medium">Quais carros</legend>
        <label className="flex items-start gap-2">
          <input type="radio" checked={modo === "automatico"} onChange={() => setModo("automatico")} />
          <span>
            Automático: seguir o filtro <span className="text-xs text-[var(--text-muted)]">(carro novo aparece sozinho com selo “novo”)</span>
          </span>
        </label>
        <label className="flex items-start gap-2">
          <input type="radio" checked={modo === "fixo"} onChange={() => setModo("fixo")} />
          <span>
            Lista fixa <span className="text-xs text-[var(--text-muted)]">(o filtro não traz carro novo; só os incluídos à mão)</span>
          </span>
        </label>
        {modo === "fixo" && modoInicial === "automatico" && (
          <p className="text-xs text-amber-700 dark:text-amber-300">Ao virar lista fixa, os {qtd} carros que o filtro traz hoje entram como incluídos à mão.</p>
        )}
      </fieldset>
      <label className="mt-4 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={visivel} onChange={(e) => setVisivel(e.target.checked)} />
        Visível para os outros admins
      </label>
    </Dialogo>
  );
}

// ─── Importar avaliações AA ──────────────────────────────────────────────────

export function ImportarAADialog({
  placasRelatorio,
  vigente,
  onImportado,
  onFechar,
}: {
  placasRelatorio: readonly string[];
  vigente: ReadonlyMap<string, AvaliacaoAA>;
  onImportado: () => Promise<void>;
  onFechar: () => void;
}) {
  const [lido, setLido] = useState<{ nome: string; sha: string; linhas: LinhaAA[]; ignoradas: number; avisos: string[]; resumo: ResumoImportAA } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [gravando, setGravando] = useState(false);
  const [progresso, setProgresso] = useState<string | null>(null);

  async function ler(f: File) {
    setErro(null);
    setLido(null);
    try {
      const buf = await f.arrayBuffer();
      const { lerAvaliacoesAA, resumirImportAA, sha256Hex } = await import("@/lib/aa/parser-avaliacoes");
      const r = lerAvaliacoesAA(buf);
      if (!r.ok) {
        setErro(r.erro);
        return;
      }
      const sha = await sha256Hex(buf);
      setLido({ nome: f.name, sha, linhas: r.linhas, ignoradas: r.ignoradas.length, avisos: r.avisos, resumo: resumirImportAA(r.linhas, placasRelatorio, vigente) });
    } catch (err) {
      console.error("[relatorios] falha ao ler arquivo do Auto Avaliar:", err);
      setErro("Não foi possível ler o arquivo. Tente de novo.");
    }
  }

  async function gravar() {
    if (!lido) return;
    setGravando(true);
    try {
      const res = await importarAvaliacoesAAEmLotes({
        arquivo_nome: lido.nome,
        arquivo_sha256: lido.sha,
        linhas: lido.linhas,
        onProgresso: (f, t) => setProgresso(t > 1 ? `${f}/${t}` : null),
      });
      showSuccessToast(
        res.novos > 0
          ? `Avaliações gravadas: ${res.inseridas} novas, ${res.atualizadas} atualizadas.`
          : "Esse arquivo já tinha sido importado; nada mudou.",
      );
      await onImportado();
      onFechar();
    } catch (e) {
      showErrorToast(e instanceof Error ? e.message : String(e));
    } finally {
      setGravando(false);
    }
  }

  return (
    <Dialogo
      titulo="Importar avaliações do Auto Avaliar"
      subtitulo="relatorio_avaliacoes (.xls/.xlsx). Vale para o sistema inteiro (todos os relatórios)."
      onFechar={onFechar}
      rodape={
        <>
          <button type="button" className={BTN} onClick={onFechar}>
            Cancelar
          </button>
          <button type="button" className={BTN_PRIM} disabled={!lido || gravando || lido.linhas.length === 0} onClick={() => void gravar()}>
            {gravando ? `Gravando${progresso ? ` ${progresso}` : ""}…` : lido ? `Gravar ${lido.resumo.distintas} avaliações` : "Gravar"}
          </button>
        </>
      }
    >
      <label className={`${BTN} cursor-pointer`}>
        <Upload className="h-4 w-4" /> Escolher arquivo
        <input
          type="file"
          accept=".xls,.xlsx"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void ler(f);
          }}
        />
      </label>
      {erro && <p className="mt-3 text-sm text-red-600">{erro}</p>}
      {lido && (
        <div className="mt-3 space-y-1 text-sm">
          <p className="text-xs text-[var(--text-muted)]">{lido.nome} · lido, ainda não gravado</p>
          <p>
            Lidas <b>{lido.resumo.lidas}</b> · avaliações distintas <b>{lido.resumo.distintas}</b>
            {lido.ignoradas > 0 && <> · {lido.ignoradas} linhas ignoradas</>}
          </p>
          <p>
            {lido.resumo.placasDoRelatorio} carros deste relatório afetados · {lido.resumo.nbsParaAA} passam de custo NBS para Auto Avaliar.
          </p>
          {lido.avisos.map((a) => (
            <p key={a} className="text-xs text-amber-700 dark:text-amber-300">
              {a}
            </p>
          ))}
          <p className="text-xs text-[var(--text-muted)]">Só ID, data, status, placa, valor avaliado e Top Dealer são gravados (nada do cliente).</p>
        </div>
      )}
    </Dialogo>
  );
}

// ─── Imprimir ────────────────────────────────────────────────────────────────

export type OpcoesImpressao = { soDaTela: boolean; comValores: boolean; linhasEmBranco: number };

export function ImprimirDialog({
  totalTela,
  totalTodos,
  onImprimir,
  onFechar,
}: {
  totalTela: number;
  totalTodos: number;
  onImprimir: (o: OpcoesImpressao) => Promise<void>;
  onFechar: () => void;
}) {
  const [o, setO] = useState<OpcoesImpressao>({ soDaTela: totalTela !== totalTodos, comValores: true, linhasEmBranco: 0 });
  const [ocupado, setOcupado] = useState(false);
  const n = (o.soDaTela ? totalTela : totalTodos) + o.linhasEmBranco;
  return (
    <Dialogo
      titulo="Imprimir · A4 paisagem"
      onFechar={onFechar}
      rodape={
        <>
          <span className="mr-auto text-xs text-[var(--text-muted)]">
            {n} linhas · ~{Math.max(1, Math.ceil(n / 28))} páginas
          </span>
          <button type="button" className={BTN} onClick={onFechar}>
            Fechar
          </button>
          <button
            type="button"
            className={BTN_PRIM}
            disabled={ocupado}
            onClick={async () => {
              setOcupado(true);
              try {
                await onImprimir(o);
              } finally {
                setOcupado(false);
              }
            }}
          >
            Imprimir
          </button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={o.soDaTela} onChange={(e) => setO({ ...o, soDaTela: e.target.checked })} />
          Só os carros da tela (filtros/busca atuais) · {totalTela} de {totalTodos}
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={o.comValores} onChange={(e) => setO({ ...o, comValores: e.target.checked })} />
          Colunas preenchíveis com os valores (desmarque para sair em branco e escrever à mão)
        </label>
        <label className="flex items-center gap-2">
          Linhas em branco para escrever à mão
          <input
            type="number"
            min={0}
            max={200}
            className="w-20 rounded-md border border-[var(--border-base)] bg-[var(--bg-surface)] px-2 py-1"
            value={o.linhasEmBranco}
            onChange={(e) => setO({ ...o, linhasEmBranco: Math.max(0, Math.min(200, Number(e.target.value) || 0)) })}
          />
        </label>
      </div>
    </Dialogo>
  );
}
