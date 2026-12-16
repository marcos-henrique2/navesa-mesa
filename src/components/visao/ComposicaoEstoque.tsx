"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { aplicarFiltrosDrillDown } from "@/lib/navigation/drill-down";
import type { ChaveComposicao, SegmentoComposicao } from "@/lib/visao/visao-geral";
import { cn, formatDecimal, formatInt } from "@/lib/utils";
import { DicaGrafico, LinhaDica } from "./GraficoColunas";
import estilos from "./visao.module.css";

const COR: Record<ChaveComposicao, string> = {
  disponivel: "var(--accfill)",
  transito: "var(--acc2)",
  preparacao: "var(--warnbar)",
  outros: "var(--cst)",
};

/**
 * Barra 100% da composição do estoque (`.cbar` + `.leg` do protótipo). Cada trecho e cada item
 * da legenda abre o Estoque filtrado. Quando o Estoque não tem filtro exato para o grupo, a
 * dica diz quantos carros vão aparecer lá (nunca promete uma contagem que a tabela não mostra).
 */
export function ComposicaoEstoque({ segmentos, revelar = false }: { segmentos: SegmentoComposicao[]; revelar?: boolean }) {
  const router = useRouter();
  const [foco, setFoco] = useState<number | null>(null);
  const total = segmentos.reduce((s, x) => s + x.qt, 0);
  if (total === 0) return null;

  const abrir = (s: SegmentoComposicao) => {
    if (!s.destino) return;
    router.push(aplicarFiltrosDrillDown("/veiculos", s.destino.filtros));
  };

  // Centro de cada trecho, em % da largura (para posicionar a dica).
  const centros = segmentos.map((s, i) => {
    const antes = segmentos.slice(0, i).reduce((soma, x) => soma + x.qt, 0);
    return ((antes + s.qt / 2) / total) * 100;
  });

  // Nome acessível do clique: quando o Estoque não tem filtro exato, diz o que abre e quantos vêm.
  const rotuloAcao = (s: SegmentoComposicao) =>
    !s.destino
      ? ""
      : s.destino.qtNoEstoque === s.qt
        ? "Ver no Estoque"
        : `Abre o Estoque em "${s.destino.descricao}" (${formatInt(s.destino.qtNoEstoque)} carros)`;

  const dica = (s: SegmentoComposicao) => (
    <>
      <b>{s.chave === "outros" ? "Parados (bloqueado, oficina, documentação)" : s.rotulo}</b>
      <LinhaDica rotulo="Carros" valor={formatInt(s.qt)} />
      <LinhaDica rotulo="do estoque" valor={`${formatDecimal((s.qt / total) * 100, 1)}%`} />
      {s.destino ? (
        <em>
          {s.destino.qtNoEstoque === s.qt
            ? "Clique para ver no Estoque"
            : `Clique para abrir o Estoque em "${s.destino.descricao}" (${formatInt(s.destino.qtNoEstoque)} carros)`}
        </em>
      ) : (
        <em>Sem filtro próprio no Estoque</em>
      )}
    </>
  );

  return (
    <div className="mt-1">
      <div className="relative">
        <div
          role="group"
          aria-label="Composição do estoque"
          className={cn(estilos.grafico, "flex h-7 gap-0.5 overflow-hidden rounded-[7px]", revelar && estilos.revela)}
          onPointerLeave={() => setFoco(null)}
        >
          {segmentos.map((s, i) => {
            const props = {
              "data-item": "",
              "data-barra": "",
              style: { flex: `${s.qt} 0 0`, background: COR[s.chave] },
              onPointerEnter: () => setFoco(i),
              onFocus: () => setFoco(i),
              onBlur: () => setFoco(null),
              className: "h-full min-w-[3px] border-0 p-0 transition-opacity duration-150 ease-out focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white",
            };
            const rotulo = `${s.rotulo}: ${formatInt(s.qt)} carros`;
            return s.destino ? (
              <button key={s.chave} type="button" aria-label={`${rotulo}. ${rotuloAcao(s)}`} onClick={() => abrir(s)} {...props} className={cn(props.className, "cursor-pointer")} />
            ) : (
              <span key={s.chave} role="img" aria-label={rotulo} tabIndex={0} {...props} />
            );
          })}
        </div>
        {foco != null && segmentos[foco] && <DicaGrafico centroPct={centros[foco]}>{dica(segmentos[foco])}</DicaGrafico>}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-1 gap-y-0.5">
        {segmentos.map((s) => {
          const conteudo = (
            <>
              <i className="size-2.5 rounded-[3px]" style={{ background: COR[s.chave] }} aria-hidden="true" />
              {s.rotulo} <b className="font-bold text-[var(--text-strong)]">{formatInt(s.qt)}</b>
            </>
          );
          const classe = "flex min-h-9 items-center gap-[7px] rounded-lg border-0 bg-transparent py-0 pr-2.5 pl-1 text-apoio text-[var(--text-muted)]";
          return s.destino ? (
            <button
              key={s.chave}
              type="button"
              onClick={() => abrir(s)}
              title={rotuloAcao(s)}
              aria-label={`${s.rotulo}: ${formatInt(s.qt)} carros. ${rotuloAcao(s)}`}
              className={cn(classe, "cursor-pointer hover:bg-surf2 hover:text-[var(--text-strong)] focus-visible:outline-2 focus-visible:outline-acc")}
            >
              {conteudo}
            </button>
          ) : (
            <span key={s.chave} className={classe}>
              {conteudo}
            </span>
          );
        })}
      </div>
    </div>
  );
}
