"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, CheckCircle2, CircleHelp } from "lucide-react";
import { lerRegistrosSync } from "@/lib/data/sync-log";
import {
  LIMITE_ATRASADO_MS,
  formatarDiaHora,
  formatarHaCurto,
  ultimaExecucao,
  ultimoSucesso,
  type RegistroSync,
} from "@/lib/sync/status-sync";
import { LINKS_CONFIGURACOES } from "@/lib/navigation/menu";
import { cn } from "@/lib/utils";
import { ICONE_MENU } from "./icones-menu";

/** Fontes do sync_log mostradas aqui (ordem de exibição). */
const FONTES: { fonte: string; label: string }[] = [
  { fonte: "veiculos", label: "Estoque" },
  { fonte: "vendas", label: "Vendas" },
  { fonte: "markup_piloto", label: "Custos do estoque" },
  { fonte: "custos", label: "Custos dos vendidos" },
];

const DESCRICAO: Record<string, string> = {
  "/upload": "Subir relatórios do NBS na mão. Raramente necessário: o sync roda sozinho a cada 2h.",
  "/lojas": "Nomes das filiais usados em todas as telas.",
  "/insights": "Relatório antigo de insights operacionais.",
  "/analise": "Relatório antigo de análise (previsão e comparativos).",
};

export function ConfiguracoesIndex() {
  const [registros, setRegistros] = useState<RegistroSync[] | null>(null);
  const [erro, setErro] = useState(false);
  const [agora, setAgora] = useState(() => new Date());

  useEffect(() => {
    let vivo = true;
    lerRegistrosSync(FONTES.map((f) => f.fonte))
      .then((r) => {
        if (!vivo) return;
        setRegistros(r);
        setAgora(new Date());
      })
      .catch(() => {
        if (vivo) setErro(true);
      });
    return () => {
      vivo = false;
    };
  }, []);

  return (
    <div className="space-y-8">
      <section aria-labelledby="status-sync">
        <h2 id="status-sync" className="mb-3 text-sm font-semibold text-[var(--text-strong)]">Status do sync com o NBS</h2>
        <div className="rounded-xl border border-[var(--border-soft)] bg-[var(--bg-surface)] shadow-[var(--shadow-sm)]">
          {erro ? (
            <p className="px-4 py-3 text-sm text-[var(--text-muted)]">Não foi possível ler o status do sync agora.</p>
          ) : !registros ? (
            <p className="px-4 py-3 text-sm text-[var(--text-muted)]">Carregando…</p>
          ) : (
            <ul className="divide-y divide-[var(--border-soft)]">
              {FONTES.map(({ fonte, label }) => (
                <LinhaStatus key={fonte} label={label} registros={registros} fonte={fonte} agora={agora} />
              ))}
            </ul>
          )}
        </div>
        <p className="mt-2 text-xs text-[var(--text-muted)]">
          O sync roda a cada 2h, 24h por dia. Mais de 3h sem atualizar já aparece em amarelo.
        </p>
      </section>

      <section aria-labelledby="outras-telas">
        <h2 id="outras-telas" className="mb-3 text-sm font-semibold text-[var(--text-strong)]">Cadastros e relatórios</h2>
        <ul className="grid gap-3 sm:grid-cols-2">
          {LINKS_CONFIGURACOES.map((l) => {
            const Icone = ICONE_MENU[l.icone];
            return (
              <li key={l.href}>
                <Link
                  href={l.href}
                  className="group flex h-full items-start gap-3 rounded-xl border border-[var(--border-soft)] bg-[var(--bg-surface)] p-4 shadow-[var(--shadow-sm)] transition hover:border-[var(--brand-300)]"
                >
                  <Icone className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand-700)] dark:text-[var(--brand-300)]" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-[var(--text-strong)]">{l.label}</span>
                    <span className="mt-0.5 block text-xs text-[var(--text-muted)]">{DESCRICAO[l.href]}</span>
                  </span>
                  <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-subtle)] transition group-hover:translate-x-0.5" aria-hidden="true" />
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

function LinhaStatus({ label, registros, fonte, agora }: { label: string; registros: RegistroSync[]; fonte: string; agora: Date }) {
  const sucesso = ultimoSucesso(registros, fonte);
  const ultima = ultimaExecucao(registros, fonte);
  const atrasado = sucesso != null && agora.getTime() - sucesso.getTime() > LIMITE_ATRASADO_MS;
  const ultimaFalhou = ultima?.status === "erro";
  const alerta = !sucesso || atrasado || ultimaFalhou;
  const Icone = !sucesso ? CircleHelp : alerta ? AlertTriangle : CheckCircle2;

  let texto: string;
  if (!sucesso) texto = ultima ? "nunca concluiu com sucesso" : "sem registro";
  else texto = `${atrasado ? "atrasado — último sucesso" : "atualizado"} ${formatarHaCurto(sucesso, agora)} (${formatarDiaHora(sucesso)})`;
  if (sucesso && ultimaFalhou) texto += " · a última rodada falhou";

  return (
    <li className="flex items-center gap-3 px-4 py-3 text-sm">
      <Icone
        className={cn(
          "h-4 w-4 shrink-0",
          alerta ? "text-amber-600 dark:text-amber-400" : "text-emerald-600 dark:text-emerald-400",
        )}
        aria-hidden="true"
      />
      <span className="w-40 shrink-0 font-medium text-[var(--text-strong)]">{label}</span>
      <span className={cn("min-w-0", alerta ? "text-amber-800 dark:text-amber-300" : "text-[var(--text-body)]")}>{texto}</span>
    </li>
  );
}
