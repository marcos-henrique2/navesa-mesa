"use client";

/**
 * Célula FIPE editável da grade. Mostra a FIPE do carro (automática ou manual) e aceita digitar
 * por cima, como as preenchíveis: Enter salva e desce, Esc desfaz. O valor digitado é a FIPE do
 * carro no site todo (fipe_batch, score manual) — o sync não sobrescreve. Vazio + Enter (ou o
 * botão ↺) apaga o manual e devolve o carro ao automático.
 */

import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { CelulaEditavel } from "./CelulaEditavel";
import { Selo } from "./comum";
import { definirFipeDigitada, voltarFipeAutomatica } from "@/lib/fipe/batch";
import { PREFIXO_FIPE_DIGITADA } from "@/lib/fipe/batch-tipos";
import { FipeSemPermissaoError } from "@/lib/data/fipe-batch";
import { decidirEdicaoFipe, type EstadoFipeCelula } from "@/lib/relatorios/linhas";
import { quandoCurto } from "@/lib/relatorios/autoria";
import type { EstadoCelula, ValorCelula } from "@/lib/relatorios/celula";
import { showErrorToast, showSuccessToast } from "@/components/ui/Toast";

const MSG_SEM_PERMISSAO = "Seu perfil não pode alterar a FIPE.";

type Local = { status: "ocioso" } | { status: "salvando"; meu: ValorCelula } | { status: "erro"; meu: ValorCelula; erro: string };

export function CelulaFipe({
  chassi,
  placa,
  valor,
  texto,
  estado,
  batchCarregado,
  linha,
  colunaId,
  autor,
  onDefinirFipe,
}: {
  chassi: string;
  placa: string;
  /** Valor exibido na coluna (FIPE ou FIPE confirmada). */
  valor: number | null;
  /** Texto formatado da coluna, mostrado enquanto o batch não carrega. */
  texto: string;
  estado: EstadoFipeCelula;
  /** Antes do batch carregar não dá para saber se há FIPE: não edita nem oferece "Definir FIPE". */
  batchCarregado: boolean;
  linha: number;
  colunaId: string;
  /** Quem está digitando (vai no rótulo "Digitado por …"). */
  autor: () => Promise<string | null>;
  onDefinirFipe: () => void;
}) {
  const [local, setLocal] = useState<Local>({ status: "ocioso" });

  const estadoCelula: EstadoCelula = {
    servidor: { valor, versao: 0, em: estado.em ?? "", por: null },
    ...local,
  };

  const tituloSelo = estado.digitada
    ? `FIPE digitada à mão${estado.rotulo ? ` (${estado.rotulo.replace(PREFIXO_FIPE_DIGITADA, "por ")})` : ""}${estado.em ? ` · ${quandoCurto(estado.em)}` : ""} · vale para o site todo; o sync não sobrescreve`
    : `FIPE escolhida à mão na tabela FIPE${estado.rotulo ? `: ${estado.rotulo}` : ""}${estado.em ? ` · ${quandoCurto(estado.em)}` : ""} · vale para o site todo; o sync não revalida`;

  async function voltar() {
    setLocal({ status: "salvando", meu: null });
    try {
      const r = await voltarFipeAutomatica(chassi);
      setLocal({ status: "ocioso" });
      if (r === "apagado") showSuccessToast(`${placa}: FIPE manual apagada. O sync tenta a FIPE automática de novo na próxima rodada.`);
      else showErrorToast(`${placa}: nada foi apagado (a FIPE já não era manual ou seu perfil não pode alterá-la). Recarreguei a FIPE do banco.`);
    } catch (e) {
      if (e instanceof FipeSemPermissaoError) {
        setLocal({ status: "ocioso" });
        showErrorToast(`${placa}: ${MSG_SEM_PERMISSAO}`);
        return;
      }
      setLocal({ status: "erro", meu: null, erro: e instanceof Error ? e.message : String(e) });
    }
  }

  async function salvar(v: ValorCelula) {
    const d = decidirEdicaoFipe(v, estado);
    if (d.acao === "recusar") {
      setLocal({ status: "ocioso" });
      showErrorToast(`${placa}: ${d.erro}`);
      return;
    }
    if (d.acao === "voltar") return voltar();
    setLocal({ status: "salvando", meu: d.preco });
    let nome: string | null = null;
    try {
      nome = await autor();
    } catch {
      // Sem nome da sessão o valor grava assim mesmo ("Digitado à mão").
    }
    const r = await definirFipeDigitada(chassi, d.preco, nome);
    if (r === "ok") setLocal({ status: "ocioso" });
    else if (r === "sem-permissao") {
      // O cache já voltou ao valor anterior; a célula mostra o que vale de fato.
      setLocal({ status: "ocioso" });
      showErrorToast(`${placa}: ${MSG_SEM_PERMISSAO}`);
    } else setLocal({ status: "erro", meu: d.preco, erro: "Não salvou no banco: a FIPE vale só nesta aba. Tente de novo." });
  }

  return (
    <div className="flex items-center justify-end gap-1.5">
      {estado.manual && (
        <>
          <Selo tom="ciano" titulo={tituloSelo}>
            FIPE manual
          </Selo>
          <button
            type="button"
            onClick={() => void voltar()}
            disabled={local.status === "salvando"}
            className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-muted)] disabled:opacity-50"
            title="Voltar para o automático (apaga a FIPE manual; o sync tenta de novo)"
            aria-label={`Voltar a FIPE de ${placa} para o automático`}
          >
            <RotateCcw className="h-3 w-3" />
          </button>
        </>
      )}
      {batchCarregado && !estado.confirmada && (
        <button
          type="button"
          onClick={onDefinirFipe}
          className="whitespace-nowrap rounded border border-[var(--brand-700)] px-1.5 py-px text-[11px] font-medium text-[var(--brand-700)] hover:bg-[var(--bg-muted)]"
          title="Escolher marca/modelo/ano na tabela FIPE (vale para o site todo)"
        >
          Definir FIPE
        </button>
      )}
      {batchCarregado ? (
        <CelulaEditavel
          catalogo
          estado={estadoCelula}
          formato="moeda"
          avisos={[]}
          mudou={false}
          titulo={`FIPE · ${placa} · digite para corrigir (vale para o site todo); vazio + Enter volta ao automático`}
          nomeDela=""
          linha={linha}
          colunaId={colunaId}
          onSalvar={(v) => void salvar(v)}
          onManterOMeu={() => undefined}
          onUsarODela={() => undefined}
        />
      ) : (
        <span>{texto}</span>
      )}
    </div>
  );
}
