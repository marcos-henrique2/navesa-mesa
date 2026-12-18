import { Info } from "lucide-react";
import {
  filtroCardComprador,
  semConsignadas,
  type MetricasRecorte,
  type ResumoPeriodo,
} from "@/lib/export/vendas-matriz/resumir-painel";
import { formatBRL, formatBRLCents, formatInt, cn } from "@/lib/utils";
import { InfoTooltip } from "./BlocoKpis";
import { fmtMargemPct, fmtPct, notaConsignadas } from "./formato";
import { LinkVerVendas, type AoFiltrarVendas } from "./comum";
import type { FiltrosVendas } from "@/lib/export/vendas-matriz/filtrar-vendas";

function CardCompacto({
  titulo,
  tooltip,
  m,
  total,
  filtro,
  descricao,
  onFiltrar,
}: {
  titulo: string;
  tooltip: string;
  m: MetricasRecorte;
  total: number;
  filtro: Partial<FiltrosVendas>;
  descricao: string;
  onFiltrar?: AoFiltrarVendas;
}) {
  const nota = notaConsignadas(m.qtdConsignadas);
  return (
    <div className="rounded-superficie border border-line bg-[var(--bg-surface)] p-4">
      <div className="flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-1.5 text-sm text-[var(--text-body)]">
          <span className="h-2.5 w-2.5 rounded-full border-2 border-o-nao" aria-hidden="true" />
          {titulo}
          <InfoTooltip texto={tooltip} rotulo={titulo} />
        </span>
        <span className="text-base font-semibold tabular-nums text-[var(--text-strong)]">
          {formatInt(m.qtd)}{" "}
          <span className="text-xs font-normal text-[var(--text-muted)]">
            venda{m.qtd === 1 ? "" : "s"} · {fmtPct(total > 0 ? (m.qtd / total) * 100 : 0)}
          </span>
        </span>
      </div>
      <p className="mt-1 text-xs tabular-nums text-[var(--text-muted)]">
        Margem{" "}
        <span className={cn("font-semibold", (m.margem ?? 0) < 0 ? "text-neg" : "text-[var(--text-body)]")}>
          {formatBRL(m.margem)}
        </span>{" "}
        ·{" "}
        <span className={cn("font-semibold", (m.margemPct ?? 0) < 0 ? "text-neg" : "text-[var(--text-body)]")}>
          {fmtMargemPct(m.margemPct)}
        </span>
        {nota && <span> · {nota}</span>}
      </p>
      <div className="mt-1">
        <LinkVerVendas qtd={m.qtd} descricao={descricao} filtro={filtro} onFiltrar={onFiltrar} />
      </div>
    </div>
  );
}

/**
 * Bloco 4 — Auto Avaliar + Não informado + nota de reconciliação (sempre visível):
 * Total = PF + PJ + Consignado + Auto Avaliar + Não informado em quantidade (como os cards);
 * em margem, PF + PJ + Auto Avaliar + Não informado (consignada fora da margem).
 */
export function BlocoReconciliacao({ resumo, onFiltrar }: { resumo: ResumoPeriodo; onFiltrar?: AoFiltrarVendas }) {
  const total = resumo.total.qtd;
  // Margem (reconciliação) com os recortes originais; quantidade e cards compactos sem as
  // consignadas, que já contam no card Consignado.
  const aa = semConsignadas(resumo.autoAvaliar);
  const ni = semConsignadas(resumo.naoInformado);
  const grupos = [
    { m: resumo.pf.metricas, rotulo: "pessoa física" },
    { m: resumo.pj.metricas, rotulo: "pessoa jurídica" },
    { m: resumo.autoAvaliar, rotulo: "Auto Avaliar" },
    { m: resumo.naoInformado, rotulo: "não informado" },
  ];
  // Quantidade: mesma divisão dos cards de comprador (PF/PJ sem consignadas + Consignado); Auto
  // Avaliar e Não informado sem as consignadas deles, que já estão no Consignado.
  const cp = resumo.compradoresPainel;
  const parcelasQtd = [
    { qtd: cp.pf.metricas.qtd, rotulo: "pessoa física" },
    { qtd: cp.pj.metricas.qtd, rotulo: "pessoa jurídica" },
    { qtd: cp.consignado.metricas.qtd, rotulo: "consignado" },
    { qtd: aa.qtd, rotulo: "Auto Avaliar" },
    { qtd: ni.qtd, rotulo: "não informado" },
  ].filter((p) => p.qtd > 0);
  // Margem sem consignado; parcelas sem margem (null) ou zeradas somem.
  const parcelasMargem = grupos.filter((g) => g.m.margem != null && Math.round(g.m.margem * 100) !== 0);

  return (
    <section aria-label="Outros canais e reconciliação do total" className="space-y-3">
      {(aa.qtd > 0 || ni.qtd > 0) && (
        <div className="grid gap-3 sm:grid-cols-2">
          {aa.qtd > 0 && (
            <CardCompacto
              titulo="Auto Avaliar (leilão)"
              tooltip="Carros vendidos por leilão na plataforma Auto Avaliar, sem vendedor da loja. Contados como canal próprio, igual ao relatório Excel (aba Resumo). Sem as consignadas (ficam no card Consignado)."
              m={aa}
              total={total}
              filtro={filtroCardComprador("autoAvaliar")}
              descricao="do Auto Avaliar"
              onFiltrar={onFiltrar}
            />
          )}
          {ni.qtd > 0 && (
            <CardCompacto
              titulo="Não informado"
              tooltip="Vendas cujo cliente não tem tipo (CPF ou CNPJ) preenchido nos dados importados do NBS. Aparecem aqui pra que o total (vendas e margem) feche. Sem as consignadas (ficam no card Consignado)."
              m={ni}
              total={total}
              filtro={filtroCardComprador("naoInformado")}
              descricao="com cliente não informado"
              onFiltrar={onFiltrar}
            />
          )}
        </div>
      )}
      <div className="flex items-start gap-1.5 text-xs tabular-nums text-[var(--text-muted)]">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <div className="space-y-0.5">
          <p>
            Total do mês: {formatInt(total)} = {parcelasQtd.map((p) => `${formatInt(p.qtd)} ${p.rotulo}`).join(" + ")}
          </p>
          {resumo.total.margem != null && parcelasMargem.length > 0 && (
            <p>
              {/* Centavos aqui de propósito: arredondar cada parcela pro real faria a soma "não fechar" por R$ 1–2. */}
              Margem: {formatBRLCents(resumo.total.margem)} total ={" "}
              {parcelasMargem
                .map((p, i) => {
                  const v = p.m.margem ?? 0;
                  // "a − R$ 154.840,66 b" em vez de "a + -R$ 154.840,66 b"
                  if (i === 0) return `${formatBRLCents(v)} ${p.rotulo}`;
                  return `${v < 0 ? "−" : "+"} ${formatBRLCents(Math.abs(v))} ${p.rotulo}`;
                })
                .join(" ")}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
