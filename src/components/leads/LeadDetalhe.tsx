"use client";
/* eslint-disable react-hooks/set-state-in-effect --
 * Carga inicial async via Supabase. Mesmo padrão do RepassesLista/InteressadosCRM.
 */

/**
 * Detalhe do lead (CRM central).
 *
 * Bloco de contato (nome/cidade/whatsapp/email) com status do relacionamento e
 * observação editáveis inline (patch otimista). Lista "Carros de interesse" com
 * badge de origem (👁 Visualizou / 📤 Ofertado) e tipo (Repasse/Estoque), status
 * do follow-up inline, WhatsApp e remover. Botão "Oferecer carro" abre o modal F4.
 *
 * Padrão visual replicado do InteressadosCRM / RepassesLista.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Loader2,
  MessageCircle,
  Trash2,
  PlusCircle,
} from "lucide-react";
import { getLead, updateLead, type Lead, type LeadPatch } from "@/lib/leads/leads";
import {
  deleteInteresse,
  ehInteresseOrfao,
  listInteressesPorLead,
  motivoAcaoIndisponivel,
  referenciaCarro,
  updateInteresse,
  LABEL_CARRO_REMOVIDO,
  ORIGEM_BADGE,
  TIPO_CARRO_LABEL,
  STATUS_FOLLOWUP_LABEL,
  STATUS_FOLLOWUP_VALUES,
  type LeadInteresse,
  type LeadInteressePatch,
  type Origem,
  type StatusFollowup,
  type TipoCarro,
} from "@/lib/leads/interesses";
import {
  STATUS_RELACIONAMENTO_LABEL,
  STATUS_RELACIONAMENTO_VALUES,
  type StatusRelacionamento,
} from "@/lib/leads/leads";
import {
  aplicarContatoOtimista,
  aplicarPromocaoLead,
  desfazerContatoLead,
  mensagemEscopoInesperado,
  registrarContatoLead,
  reverterContatoOtimista,
  reverterPromocaoLead,
  type ContatoAnterior,
} from "@/lib/leads/contato";
import { gerarMensagemLead } from "@/lib/repasses/gerar-mensagem-lead";
import { cn } from "@/lib/utils";
import { Botao, botaoClasses } from "@/components/ui/Botao";
import { StatusChip } from "@/components/ui/StatusChip";
import { formatarDataBR, hojeLocal } from "@/lib/utils/data-local";
import { showErrorToast, showInfoToast, showSuccessToast } from "@/components/ui/Toast";
import { MensagemLeadModal } from "@/components/repasses/MensagemLeadModal";
import { OferecerCarroModal } from "./OferecerCarroModal";

export function LeadDetalhe({ leadId }: { leadId: number }) {
  const [lead, setLead] = useState<Lead | null>(null);
  const [interesses, setInteresses] = useState<LeadInteresse[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);

  const [oferecerOpen, setOferecerOpen] = useState(false);
  const [verMensagem, setVerMensagem] = useState<LeadInteresse | null>(null);

  useEffect(() => {
    if (!Number.isFinite(leadId)) {
      setErro("Lead inválido.");
      setCarregando(false);
      return;
    }
    let vivo = true;
    (async () => {
      try {
        const [l, lista] = await Promise.all([
          getLead(leadId),
          listInteressesPorLead(leadId),
        ]);
        if (!vivo) return;
        if (!l) {
          setErro("Lead não encontrado.");
          return;
        }
        setLead(l);
        setInteresses(lista);
      } catch (e) {
        if (!vivo) return;
        setErro(e instanceof Error ? e.message : String(e));
      } finally {
        if (vivo) setCarregando(false);
      }
    })();
    return () => {
      vivo = false;
    };
  }, [leadId]);

  // ─── Patch do lead (status / observação) ─────────────────────────────────────
  const handlePatchLead = useCallback(
    async (patch: LeadPatch) => {
      if (!lead) return;
      const anterior = lead;
      setLead((prev) =>
        prev
          ? {
              ...prev,
              ...("status_relacionamento" in patch && patch.status_relacionamento
                ? { status_relacionamento: patch.status_relacionamento }
                : {}),
              ...("observacao" in patch ? { observacao: patch.observacao ?? null } : {}),
            }
          : prev,
      );
      try {
        const atualizado = await updateLead(lead.id, patch);
        setLead(atualizado);
      } catch (e) {
        setLead(anterior);
        showErrorToast(`Erro ao salvar: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
    [lead],
  );

  // ─── Patch do interesse (status do follow-up) ────────────────────────────────
  const handlePatchInteresse = useCallback(
    async (id: number, patch: LeadInteressePatch) => {
      const anterior = interesses.find((i) => i.id === id);
      if (!anterior) return;
      setInteresses((prev) =>
        prev.map((i) =>
          i.id === id
            ? {
                ...i,
                ...("status_followup" in patch && patch.status_followup
                  ? { status_followup: patch.status_followup }
                  : {}),
              }
            : i,
        ),
      );
      try {
        const atualizado = await updateInteresse(id, patch);
        setInteresses((prev) => prev.map((i) => (i.id === id ? atualizado : i)));
      } catch (e) {
        setInteresses((prev) => prev.map((i) => (i.id === id ? anterior : i)));
        showErrorToast(`Erro ao salvar: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
    [interesses],
  );

  // ─── Registro de contato ─────────────────────────────────────────────────────
  // Mesmo fluxo do InteressadosCRM, via a lib compartilhada: patch otimista →
  // RPC (com 1 retry) → toast com "Desfazer", ou rollback + "Tentar de novo".
  const registrarContato = useCallback((leadId: number, interesse: LeadInteresse) => {
    const anterior: ContatoAnterior = {
      status_followup: interesse.status_followup,
      data_contato: interesse.data_contato,
    };
    const hoje = hojeLocal();

    function disparar() {
      setInteresses((prev) => aplicarContatoOtimista(prev, interesse.id, hoje));

      void (async () => {
        try {
          const resultado = await registrarContatoLead({
            leadId,
            interesseId: interesse.id,
            repasseId: interesse.repasse_id,
            statusAtual: anterior.status_followup,
          });

          // A RPC pode ter promovido o lead 'novo' → 'contatado'. Esta tela EXIBE o
          // status do lead, então ela precisa refletir isso na hora — senão o badge
          // fica mentindo "novo" até um reload.
          const promovido = resultado.statusPromovido;
          if (promovido) setLead((prev) => aplicarPromocaoLead(prev, true));

          // Escopo inesperado: a RPC caiu no fallback e marcou 0 ou N interesses em vez
          // do carro pedido. A promoção do lead acima vale (o banco fez), mas o
          // "Desfazer" não pode ser oferecido — ele é escopado num interesse só e
          // reverteria 1 de N. O aviso pede recarga porque a lista em memória divergiu.
          if (resultado.escopoInesperado) {
            showErrorToast(mensagemEscopoInesperado(resultado.interessesMarcados), {
              duracaoMs: 12000,
            });
            return;
          }

          const base = `Contato sobre ${interesse.modelo_snapshot} registrado hoje.`;
          const msg =
            anterior.data_contato != null
              ? `${base} Já havia contato em ${formatarDataBR(anterior.data_contato)}.`
              : base;

          showSuccessToast(msg, {
            duracaoMs: 8000,
            acao: {
              label: "Desfazer",
              onClick: () => {
                setInteresses((prev) => reverterContatoOtimista(prev, interesse.id, anterior));
                // Desfazer COMPLETO: o interesse e a promoção do lead. Sem a segunda
                // parte o lead ficava 'contatado' sem contato registrado.
                setLead((prev) => reverterPromocaoLead(prev, promovido));
                void desfazerContatoLead({
                  leadId,
                  interesseId: interesse.id,
                  anterior,
                  statusPromovido: promovido,
                  dataContato: resultado.dataContato,
                })
                  .then((r) => {
                    // O banco pode ter barrado o rebaixamento: outro carro DESTE lead
                    // foi contatado dentro dos 8s e esse contato continua valendo.
                    // Desfaz o próprio otimismo do badge — mas só se ele ainda estiver
                    // no 'novo' que nós colocamos (o usuário pode ter mexido no meio).
                    if (promovido && !r.leadRebaixado && r.outroContatoNoDia) {
                      setLead((prev) =>
                        prev?.status_relacionamento === "novo"
                          ? aplicarPromocaoLead(prev, true)
                          : prev,
                      );
                      showInfoToast(
                        "Contato desfeito neste carro. O lead continua como \"contatado\" " +
                          "porque outro carro dele foi contatado agora há pouco.",
                      );
                    }
                  })
                  .catch((e: unknown) => {
                    setInteresses((prev) => aplicarContatoOtimista(prev, interesse.id, hoje));
                    setLead((prev) => aplicarPromocaoLead(prev, promovido));
                    showErrorToast(
                      `Não consegui desfazer: ${e instanceof Error ? e.message : String(e)}`,
                    );
                  });
              },
            },
          });
        } catch (e) {
          setInteresses((prev) => reverterContatoOtimista(prev, interesse.id, anterior));
          showErrorToast(
            `Não consegui registrar o contato: ${e instanceof Error ? e.message : String(e)}`,
            { duracaoMs: 8000, acao: { label: "Tentar de novo", onClick: disparar } },
          );
        }
      })();
    }

    disparar();
  }, []);

  // ─── WhatsApp por interesse ──────────────────────────────────────────────────
  const handleWhatsapp = useCallback(
    (interesse: LeadInteresse) => {
      if (!lead) return;
      // Sem celular: botão desabilitado; nada é gravado.
      if (!lead.telefone_whatsapp) {
        showInfoToast("Esse lead não tem celular pra WhatsApp.");
        return;
      }
      // modelo_snapshot já embute modelo+ano; passa como modelo do carro.
      const msg = gerarMensagemLead(
        { modelo: interesse.modelo_snapshot, ano: null, km: null },
        { nome: lead.nome },
        interesse.origem,
      );
      // window.open PRIMEIRO e síncrono (senão o navegador bloqueia o popup).
      const url = `https://wa.me/${lead.telefone_whatsapp}?text=${encodeURIComponent(msg)}`;
      window.open(url, "_blank", "noopener");

      registrarContato(lead.id, interesse);
    },
    [lead, registrarContato],
  );

  const handleRemover = useCallback(
    async (id: number) => {
      const anterior = interesses;
      setInteresses((prev) => prev.filter((i) => i.id !== id));
      try {
        await deleteInteresse(id);
      } catch (e) {
        setInteresses(anterior);
        showErrorToast(`Erro ao remover: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
    [interesses],
  );

  const handleOfertado = useCallback(
    (interesse: LeadInteresse) => {
      setInteresses((prev) => [interesse, ...prev]);
      setOferecerOpen(false);
      // Abre direto a mensagem da oferta.
      setVerMensagem(interesse);
    },
    [],
  );

  if (carregando) {
    return (
      <div className="flex items-center gap-2 text-sm text-[var(--text-muted)]">
        <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> Carregando lead…
      </div>
    );
  }

  if (erro || !lead) {
    return (
      <p role="alert" className="text-corpo text-neg">
        Erro: {erro ?? "lead ausente"}
      </p>
    );
  }

  return (
    <div className="space-y-6">
      {/* Voltar */}
      <Link
        href="/leads"
        className={botaoClasses({ tamanho: "sm" })}
      >
        <ArrowLeft aria-hidden="true" /> Leads
      </Link>

      {/* Bloco de contato */}
      <div className="rounded-superficie border border-line bg-[var(--bg-surface)] p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-[var(--text-strong)]">{lead.nome}</h2>
            <div className="mt-1 space-y-0.5 text-corpo text-[var(--text-muted)]">
              <p>{lead.cidade_uf ?? "—"}</p>
              <p className="font-mono text-apoio">
                {lead.telefone_whatsapp ?? (
                  <span className="font-bold text-warn">sem WhatsApp</span>
                )}
              </p>
              <p className="text-apoio">{lead.email ?? "—"}</p>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <label className="text-rotulo font-bold uppercase tracking-[0.06em] text-[var(--text-muted)]">
              Relacionamento
            </label>
            <RelacionamentoSelect
              value={lead.status_relacionamento}
              onChange={(v) => void handlePatchLead({ status_relacionamento: v })}
            />
          </div>
        </div>

        {/* Observação */}
        <div className="mt-4">
          <label className="text-rotulo font-bold uppercase tracking-[0.06em] text-[var(--text-muted)]">
            Observação
          </label>
          <ObservacaoInput
            value={lead.observacao}
            onCommit={(v) => void handlePatchLead({ observacao: v })}
          />
        </div>
      </div>

      {/* Carros de interesse */}
      <div className="flex items-center justify-between">
        <h3 className="text-secao font-bold text-[var(--text-strong)]">
          Carros de interesse{" "}
          <span className="text-apoio font-normal text-[var(--text-muted)]">
            ({interesses.length})
          </span>
        </h3>
        <Botao variante="primario" tamanho="sm" onClick={() => setOferecerOpen(true)}>
          <PlusCircle aria-hidden="true" /> Oferecer carro
        </Botao>
      </div>

      {interesses.length === 0 ? (
        <div className="rounded-superficie border border-dashed border-line2 p-10 text-center">
          <p className="text-corpo text-[var(--text-muted)]">
            Nenhum carro de interesse ainda. Clique em “Oferecer carro” pra apresentar um.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {interesses.map((i) => (
            <li
              key={i.id}
              className="rounded-superficie border border-line bg-[var(--bg-surface)] p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <OrigemBadge origem={i.origem} />
                    <TipoBadge tipo={i.tipo_carro} />
                    {ehInteresseOrfao(i) && <BadgeCarroRemovido />}
                  </div>
                  <p className="mt-1.5 font-medium text-[var(--text-strong)]">{i.modelo_snapshot}</p>
                  <p className="mt-0.5 text-rotulo text-[var(--text-muted)]">
                    <RefCarro interesse={i} />
                    {i.origem === "visualizou" && ` · ${i.qtd_visualizacoes} visualização(ões)`}
                  </p>
                </div>

                <div className="flex flex-col items-end gap-2">
                  <StatusFollowupSelect
                    value={i.status_followup}
                    onChange={(v) => void handlePatchInteresse(i.id, { status_followup: v })}
                  />
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleWhatsapp(i)}
                      disabled={!lead.telefone_whatsapp}
                      title={
                        lead.telefone_whatsapp
                          ? "Abrir WhatsApp com mensagem pronta"
                          : "Sem celular pra WhatsApp"
                      }
                      className={cn(
                        botaoClasses({ tamanho: "xs" }),
                        "border-[color-mix(in_srgb,var(--pos)_45%,transparent)] bg-posbg text-pos hover:not-disabled:bg-[color-mix(in_srgb,var(--pos)_22%,transparent)]",
                      )}
                    >
                      <MessageCircle aria-hidden="true" /> WhatsApp
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRemover(i.id)}
                      title="Remover interesse"
                      aria-label={`Remover ${i.modelo_snapshot}`}
                      className={cn(
                        botaoClasses({ tamanho: "xs" }),
                        "border-[color-mix(in_srgb,var(--neg)_45%,transparent)] bg-negbg text-neg hover:not-disabled:bg-[color-mix(in_srgb,var(--neg)_20%,transparent)]",
                      )}
                    >
                      <Trash2 aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <OferecerCarroModal
        leadId={lead.id}
        open={oferecerOpen}
        onClose={() => setOferecerOpen(false)}
        onOfertado={handleOfertado}
      />

      {verMensagem && (
        <MensagemLeadModal
          key={verMensagem.id}
          carro={{ modelo: verMensagem.modelo_snapshot, ano: null, km: null }}
          nome={lead.nome}
          telefoneWhatsapp={lead.telefone_whatsapp}
          contexto={verMensagem.origem}
          aoAbrirWhatsapp={() => registrarContato(lead.id, verMensagem)}
          open={true}
          onClose={() => setVerMensagem(null)}
        />
      )}
    </div>
  );
}

// ─── Subcomponentes ───────────────────────────────────────────────────────────

function OrigemBadge({ origem }: { origem: Origem }) {
  return <StatusChip tom={origem === "oferta" ? "info" : "neutro"}>{ORIGEM_BADGE[origem]}</StatusChip>;
}

/**
 * Órfão (migration 033): o repasse foi deletado e `repasse_id` virou NULL. A
 * linha NÃO some — ela ainda diz que esse lead procurou esse carro, e esse
 * histórico é escasso. O badge existe pra o Marcos não achar que a tela perdeu o
 * link por bug.
 */
function BadgeCarroRemovido() {
  return (
    <span title={motivoAcaoIndisponivel({ tipo_carro: "repasse", repasse_id: null, chassi: null }) ?? ""}>
      <StatusChip tom="aviso">{LABEL_CARRO_REMOVIDO}</StatusChip>
    </span>
  );
}

/**
 * Linha de referência do carro. Cada caso da união é explícito: o "removido"
 * mostra o motivo em vez de um traço mudo, e o link só existe quando há repasse
 * pra abrir.
 */
function RefCarro({ interesse }: { interesse: LeadInteresse }) {
  const ref = referenciaCarro(interesse);
  switch (ref.tipo) {
    case "repasse":
      return (
        <Link href={`/repasses/${ref.repasseId}/interessados`} className="text-acc hover:underline">
          Repasse #{ref.repasseId}
        </Link>
      );
    case "estoque":
      return <span className="font-mono">{ref.chassi}</span>;
    case "removido":
      return (
        <span
          className="italic text-warn"
          title={motivoAcaoIndisponivel(interesse) ?? ""}
        >
          Repasse removido — sem página pra abrir
        </span>
      );
    case "indefinido":
      return <>—</>;
  }
}

function TipoBadge({ tipo }: { tipo: TipoCarro }) {
  return <StatusChip tom="neutro">{TIPO_CARRO_LABEL[tipo]}</StatusChip>;
}

/** Select no estilo `.sel.sm` do protótipo: neutro (a situação está no texto, não na cor). */
const SELECT_BASE =
  "min-h-[34px] w-full rounded-controle border border-line2 bg-[var(--bg-surface)] px-2.5 text-apoio font-semibold text-[var(--text-strong)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acc";

function StatusFollowupSelect({
  value,
  onChange,
}: {
  value: StatusFollowup;
  onChange: (v: StatusFollowup) => void;
}) {
  return (
    <select
      aria-label="Status do follow-up"
      className={cn(SELECT_BASE, "min-w-[120px]")}
      value={value}
      onChange={(e) => onChange(e.target.value as StatusFollowup)}
    >
      {STATUS_FOLLOWUP_VALUES.map((v) => (
        <option key={v} value={v}>
          {STATUS_FOLLOWUP_LABEL[v]}
        </option>
      ))}
    </select>
  );
}

function RelacionamentoSelect({
  value,
  onChange,
}: {
  value: StatusRelacionamento;
  onChange: (v: StatusRelacionamento) => void;
}) {
  return (
    <select
      aria-label="Status do relacionamento"
      className={cn(SELECT_BASE, "min-w-[140px]")}
      value={value}
      onChange={(e) => onChange(e.target.value as StatusRelacionamento)}
    >
      {STATUS_RELACIONAMENTO_VALUES.map((v) => (
        <option key={v} value={v}>
          {STATUS_RELACIONAMENTO_LABEL[v]}
        </option>
      ))}
    </select>
  );
}

/** Observação inline — commit no blur/Enter, Escape reverte. */
function ObservacaoInput({
  value,
  onCommit,
}: {
  value: string | null;
  onCommit: (v: string | null) => void;
}) {
  const [draft, setDraft] = useState<string>(value ?? "");

  useEffect(() => {
    setDraft(value ?? "");
  }, [value]);

  function commit() {
    const novo = draft.trim() === "" ? null : draft;
    if (novo === (value ?? null)) return;
    onCommit(novo);
  }

  return (
    <input
      type="text"
      aria-label="Observação do lead"
      placeholder="Anotação livre sobre o lead…"
      className="mt-1 min-h-9 w-full rounded-controle border border-line2 bg-[var(--bg-surface)] px-3 text-corpo text-[var(--text-strong)] placeholder:text-[var(--text-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acc"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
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
