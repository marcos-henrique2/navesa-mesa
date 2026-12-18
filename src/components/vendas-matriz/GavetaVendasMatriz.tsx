"use client";

import { useMemo, type ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { Gaveta } from "@/components/ui/Gaveta";
import { Placa } from "@/components/ui/Placa";
import { SeloConsignado } from "@/components/ui/SeloConsignado";
import { Painel } from "@/components/ui/Painel";
import { Tabela, Td, Th } from "@/components/ui/Tabela";
import { SkeletonBar } from "@/components/ui/Skeleton";
import { MiniBarras } from "@/components/graficos/MiniBarras";
import { BarrasDivergentes } from "@/components/graficos/BarrasDivergentes";
import { LinhaTip, TituloTip } from "@/components/graficos/useFocoGrafico";
import { calcularDerivadosLinha, type LinhaVendaMatriz } from "@/lib/export/vendas-matriz/tipos";
import { chaveVendedor, rotuloVendedor } from "@/lib/export/vendas-matriz/filtrar-vendas";
import { metricasDe } from "@/lib/export/vendas-matriz/resumir-painel";
import { rankingVendedores } from "@/lib/export/vendas-matriz/vendedores-painel";
import {
  diasEstoqueMedio,
  margensPorVenda,
  mediaDaLoja,
  montarPonte,
  resumoLucroPrejuizo,
  serieMensalVendedor,
  type ChaveDegrau,
} from "@/lib/export/vendas-matriz/graficos-painel";
import { formatarEixoBRL } from "@/lib/graficos/escala";
import { cn, formatBRL, formatInt } from "@/lib/utils";
import type { EstadoAno } from "./AbaVendedores";
import { fmtFrac, type AoFiltrarVendas } from "./comum";
import { mesCurto, nomeMesAnoCapitalizado } from "./formato";
import { LinhaVendaExpandida, TITULO_SELO_CONSIG, dataCurta } from "./TabelaVendasMatriz";
import { TipVenda, idVenda } from "./GraficosResumo";
import { GraficoOuDados, useVerDados } from "./VerDados";

export type VistaGaveta =
  | { tipo: "conta"; linha: LinhaVendaMatriz }
  | { tipo: "degrau"; chave: ChaveDegrau }
  | { tipo: "vendedor"; chave: string };

export type ContextoGaveta = {
  codEmpresa: number;
  /** Nome da loja no cadastro (rótulo do contexto da gaveta). */
  nomeLoja: string;
  mes: number;
  ano: number;
  parcial: boolean;
  /** Linhas do recorte (ponte). */
  linhasRecorte: LinhaVendaMatriz[];
  recorteAtivo: boolean;
  /** Mês inteiro (painel do vendedor compara com a loja toda). */
  linhasMes: LinhaVendaMatriz[];
  estadoAno: EstadoAno;
  onFiltrar: AoFiltrarVendas;
};

function nomeVista(v: VistaGaveta): string {
  if (v.tipo === "conta") return `conta do carro ${v.linha.placa}`;
  if (v.tipo === "vendedor") return rotuloVendedor(v.chave);
  return "a lista do degrau";
}

/**
 * Gaveta da Vendas Matriz: conta do carro, vendas de um degrau da ponte e painel do vendedor,
 * em pilha ("Voltar"). Nada aqui calcula número novo: tudo sai das funções do painel/Excel.
 */
export function GavetaVendasMatriz({
  aberta,
  pilha,
  ctx,
  onEmpilhar,
  onVoltar,
  onFechar,
}: {
  aberta: boolean;
  pilha: VistaGaveta[];
  ctx: ContextoGaveta;
  onEmpilhar: (v: VistaGaveta) => void;
  onVoltar: () => void;
  onFechar: () => void;
}) {
  const vista = pilha[pilha.length - 1];
  if (!vista) return null;
  const anterior = pilha.length > 1 ? pilha[pilha.length - 2] : null;
  const nomeMes = nomeMesAnoCapitalizado(ctx.mes, ctx.ano);
  let titulo: ReactNode;
  let contexto: ReactNode;
  let corpo: ReactNode;

  if (vista.tipo === "conta") {
    const l = vista.linha;
    titulo = (
      <>
        <Placa placa={l.placa} grande />
        <span className="min-w-0">
          {l.descricaoVeiculo} {l.anoModelo}
        </span>
      </>
    );
    contexto = `Conta do carro · venda em ${dataCurta(l.dataVenda)} · ${rotuloVendedor(chaveVendedor(l))}`;
    corpo = <ContaDoCarro l={l} codEmpresa={ctx.codEmpresa} />;
  } else if (vista.tipo === "degrau") {
    const ponte = montarPonte(ctx.linhasRecorte);
    const d = ponte.degraus.find((x) => x.chave === vista.chave);
    titulo = (
      <>
        {d?.tipo === "desconto" ? "(−) " : ""}
        {d?.rotulo}
        <span className="text-[14px] font-semibold text-[var(--text-muted)] tabular-nums">{formatBRL(d?.valor ?? 0)}</span>
      </>
    );
    contexto = `${ctx.nomeLoja} · ${nomeMes}${ctx.recorteAtivo ? " · recorte do filtro rápido" : ""}`;
    corpo = d ? (
      <ListaDegrau
        linhas={ponte.linhas}
        consignadas={ponte.consignadas}
        valor={(l) => d.porVenda(l) ?? 0}
        resultado={d.tipo === "resultado"}
        onAbrir={(l) => onEmpilhar({ tipo: "conta", linha: l })}
      />
    ) : null;
  } else {
    titulo = rotuloVendedor(vista.chave);
    contexto = `Painel do vendedor · ${ctx.nomeLoja} · ${nomeMes}`;
    corpo = <PainelVendedor chave={vista.chave} ctx={ctx} onAbrirConta={(l) => onEmpilhar({ tipo: "conta", linha: l })} />;
  }

  return (
    <Gaveta
      aberta={aberta}
      onFechar={onFechar}
      titulo={titulo}
      contexto={contexto}
      onVoltar={anterior ? onVoltar : undefined}
      rotuloVoltar={anterior ? `Voltar para ${nomeVista(anterior)}` : undefined}
      chaveConteudo={`${pilha.length}:${vista.tipo}:${vista.tipo === "conta" ? idVenda(vista.linha) : vista.chave}`}
    >
      {corpo}
    </Gaveta>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// Conta do carro
// ═══════════════════════════════════════════════════════════════════════════

function Quadro({ rotulo, valor, apoio, negativo }: { rotulo: string; valor: ReactNode; apoio?: ReactNode; negativo?: boolean }) {
  return (
    <div className="rounded-controle border border-line bg-[var(--bg-surface)] px-3.5 py-3">
      <p className="text-rotulo font-bold text-[var(--text-muted)]">{rotulo}</p>
      <p className={cn("mt-0.5 text-[19px] font-bold tracking-[-0.015em] tabular-nums", negativo ? "text-neg" : "text-[var(--text-strong)]")}>{valor}</p>
      {apoio != null && <p className="mt-0.5 text-rotulo text-[var(--text-muted)]">{apoio}</p>}
    </div>
  );
}

function ContaDoCarro({ l, codEmpresa }: { l: LinhaVendaMatriz; codEmpresa: number }) {
  const m = calcularDerivadosLinha(l).margemLiquida;
  const pct = m != null && l.valorVenda != null && l.valorVenda > 0 ? fmtFrac(m / l.valorVenda) : null;
  return (
    <>
      <div className="grid grid-cols-3 gap-2.5 max-sm:grid-cols-1">
        <Quadro rotulo="Venda" valor={formatBRL(l.valorVenda)} />
        <Quadro
          rotulo="Margem gerencial"
          valor={formatBRL(m)}
          apoio={[pct && `${pct} da venda`, l.consignado && "consignada: fora dos totais"].filter(Boolean).join(" · ") || undefined}
          negativo={(m ?? 0) < 0}
        />
        <Quadro rotulo="Dias em estoque" valor={l.diasEstoque != null ? formatInt(l.diasEstoque) : "—"} apoio={`Vendedor ${rotuloVendedor(chaveVendedor(l))}`} />
      </div>
      <Painel className="p-4">
        <LinhaVendaExpandida l={l} codEmpresa={codEmpresa} empilhada />
      </Painel>
    </>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// Vendas de um degrau da ponte
// ═══════════════════════════════════════════════════════════════════════════

function ItemVenda({ l, valor, sub, onAbrir }: { l: LinhaVendaMatriz; valor: ReactNode; sub?: ReactNode; onAbrir: () => void }) {
  return (
    <li className="border-t border-line first:border-t-0">
      <button
        type="button"
        onClick={onAbrir}
        className="grid min-h-[52px] w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 rounded-lg px-1 py-2.5 text-left hover:bg-hov focus-visible:outline-2 focus-visible:outline-acc"
      >
        <span className="min-w-0">
          <b className="block truncate text-corpo text-[var(--text-strong)]">
            {l.descricaoVeiculo} {l.anoModelo}
          </b>
          <small className="flex flex-wrap items-center gap-1.5 text-rotulo text-[var(--text-muted)]">
            <Placa placa={l.placa} />
            {dataCurta(l.dataVenda)} · {rotuloVendedor(chaveVendedor(l))}
            {l.consignado && <SeloConsignado titulo={TITULO_SELO_CONSIG} />}
          </small>
        </span>
        <span className="text-right text-corpo font-semibold tabular-nums">
          {valor}
          {sub != null && <small className="block text-rotulo font-normal text-[var(--text-muted)]">{sub}</small>}
        </span>
      </button>
    </li>
  );
}

function ListaDegrau({
  linhas,
  consignadas,
  valor,
  resultado,
  onAbrir,
}: {
  linhas: LinhaVendaMatriz[];
  consignadas: number;
  valor: (l: LinhaVendaMatriz) => number;
  resultado: boolean;
  onAbrir: (l: LinhaVendaMatriz) => void;
}) {
  const ordenadas = [...linhas].sort(resultado ? (a, b) => valor(a) - valor(b) : (a, b) => Math.abs(valor(b)) - Math.abs(valor(a)));
  return (
    <>
      <p className="text-apoio text-[var(--text-muted)]">
        {formatInt(linhas.length)} vendas sem consignadas
        {consignadas > 0 ? ` (${formatInt(consignadas)} consignada${consignadas === 1 ? "" : "s"} fora da margem)` : ""}.{" "}
        {resultado ? "Ordenadas da pior para a melhor." : "Ordenadas do maior para o menor valor."} Toque numa venda para abrir a conta do carro.
      </p>
      <div className="rounded-superficie border border-line bg-[var(--bg-surface)] px-3">
        <ul>
          {ordenadas.map((l) => {
            const v = valor(l);
            return (
              <ItemVenda
                key={idVenda(l)}
                l={l}
                valor={<span className={cn(resultado && v < 0 && "text-neg")}>{formatBRL(v)}</span>}
                sub={l.valorVenda != null && l.valorVenda > 0 ? `${fmtFrac(v / l.valorVenda)} da venda` : undefined}
                onAbrir={() => onAbrir(l)}
              />
            );
          })}
        </ul>
      </div>
    </>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// Painel do vendedor
// ═══════════════════════════════════════════════════════════════════════════

function Diferenca({ v, fmt, menosEhMelhor = false }: { v: number | null; fmt: (n: number) => string; menosEhMelhor?: boolean }) {
  if (v == null || v === 0) return null;
  // Diferença que some no arredondamento da tela (resto de float) não vira "+R$ 0,00" colorido.
  if (fmt(Math.abs(v)) === fmt(0)) return null;
  const bom = menosEhMelhor ? v < 0 : v > 0;
  return (
    <span className={cn("font-semibold tabular-nums", bom ? "text-pos" : "text-neg")}>
      {v > 0 ? "+" : "−"}
      {fmt(Math.abs(v))}
    </span>
  );
}

const NF1 = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function PainelVendedor({ chave, ctx, onAbrirConta }: { chave: string; ctx: ContextoGaveta; onAbrirConta: (l: LinhaVendaMatriz) => void }) {
  const doMes = useMemo(() => ctx.linhasMes.filter((l) => chaveVendedor(l) === chave), [ctx.linhasMes, chave]);
  const m = metricasDe(doMes);
  const dias = diasEstoqueMedio(doMes);
  const chavesTime = useMemo(() => rankingVendedores(ctx.linhasMes, null).vendedores.map((v) => v.chave), [ctx.linhasMes]);
  const loja = useMemo(() => mediaDaLoja(ctx.linhasMes, chavesTime), [ctx.linhasMes, chavesTime]);
  const vendas = useMemo(() => margensPorVenda(doMes), [doMes]);
  const lp = resumoLucroPrejuizo(vendas);
  const porId = new Map(vendas.map((v) => [idVenda(v.linha), v]));
  const sub = (x: number | null, y: number | null) => (x != null && y != null ? x - y : null);
  const fmtPp = (n: number) => `${NF1.format(n * 100)} p.p.`;

  return (
    <>
      <div className="grid grid-cols-3 gap-2.5 max-sm:grid-cols-2">
        <Quadro rotulo="Vendas" valor={formatInt(m.qtd)} apoio={<>Média da loja {loja.qtd != null ? NF1.format(loja.qtd) : "—"} <Diferenca v={sub(m.qtd, loja.qtd)} fmt={(n) => NF1.format(n)} /></>} />
        <Quadro rotulo="Receita" valor={formatBRL(m.receita)} apoio={<>Média da loja {formatBRL(loja.receita)} <Diferenca v={sub(m.receita, loja.receita)} fmt={formatBRL} /></>} />
        <Quadro
          rotulo="Margem gerencial"
          valor={formatBRL(m.margem)}
          negativo={(m.margem ?? 0) < 0}
          apoio={<>Média da loja {formatBRL(loja.margem)} <Diferenca v={sub(m.margem, loja.margem)} fmt={formatBRL} /></>}
        />
        <Quadro
          rotulo="Margem %"
          valor={fmtFrac(m.margemPct)}
          negativo={(m.margemPct ?? 0) < 0}
          apoio={<>Loja {fmtFrac(loja.margemPct)} <Diferenca v={sub(m.margemPct, loja.margemPct)} fmt={fmtPp} /></>}
        />
        <Quadro rotulo="Ticket médio" valor={formatBRL(m.ticket)} apoio={<>Loja {formatBRL(loja.ticket)} <Diferenca v={sub(m.ticket, loja.ticket)} fmt={formatBRL} /></>} />
        <Quadro
          rotulo="Dias em estoque (média)"
          valor={dias != null ? NF1.format(dias) : "—"}
          apoio={<>Loja {loja.diasEstoque != null ? NF1.format(loja.diasEstoque) : "—"} <Diferenca v={sub(dias, loja.diasEstoque)} fmt={(n) => NF1.format(n)} menosEhMelhor /></>}
        />
      </div>
      {/* Caminho de 1 clique que o ranking tinha antes (ia direto à aba Vendas), no topo do painel.
          `origem: null` anula a origem do recorte: a lista devolve as N vendas do mês inteiro. */}
      <button
        type="button"
        onClick={() => ctx.onFiltrar({ vendedor: chave, origem: null })}
        className="inline-flex items-center gap-1 justify-self-start text-apoio font-semibold text-acc hover:underline focus-visible:outline-2 focus-visible:outline-acc"
      >
        Ver as {formatInt(m.qtd)} vendas na aba Vendas <ArrowRight className="size-3.5" aria-hidden="true" />
      </button>
      <p className="text-rotulo text-[var(--text-muted)]">
        Média da loja = total dos {formatInt(loja.vendedores)} vendedores da {ctx.nomeLoja} no mês ÷ {formatInt(loja.vendedores)} (sem Auto Avaliar). Margem %, ticket e
        dias da loja são os do total, sem consignadas. Em dias em estoque, menos é melhor.
        {m.qtdConsignadas > 0 && ` ${formatInt(m.qtdConsignadas)} consignada${m.qtdConsignadas === 1 ? "" : "s"} dele contam nas vendas, fora da margem.`}
      </p>

      <MesAMesVendedor chave={chave} ctx={ctx} />

      <Painel
        titulo="Vendas dele: lucro × prejuízo"
        apoio={`${formatInt(lp.qtdLucro)} com lucro · ${formatInt(lp.qtdPrejuizo)} com prejuízo`}
        className="p-4"
      >
        {vendas.length === 0 ? (
          <p className="text-apoio text-[var(--text-muted)]">Nenhuma venda com margem calculável no mês.</p>
        ) : (
          <BarrasDivergentes
            id={`vm-vend-dist-${chave}`}
            altura={180}
            itens={vendas.map((v) => ({ chave: idVenda(v.linha), valor: v.margem, aria: `${v.linha.placa}: margem ${formatBRL(v.margem)}. Abrir a conta do carro.` }))}
            ariaLabel={`Margem de cada venda de ${rotuloVendedor(chave)}`}
            tooltip={(k) => {
              const v = porId.get(k);
              return v ? <TipVenda v={v} /> : null;
            }}
            onAtivar={(k) => {
              const v = porId.get(k);
              if (v) onAbrirConta(v.linha);
            }}
          />
        )}
      </Painel>
    </>
  );
}

function MesAMesVendedor({ chave, ctx }: { chave: string; ctx: ContextoGaveta }) {
  const { ver, botao, idGrafico, idTabela } = useVerDados(`vend-mes-${chave}`);
  const serie = useMemo(
    () => (ctx.estadoAno.status === "ok" ? serieMensalVendedor(ctx.estadoAno.linhasAno, chave, ctx.mes) : null),
    [ctx.estadoAno, chave, ctx.mes],
  );
  const rot = (mes: number) => mesCurto(mes, ctx.ano).charAt(0).toUpperCase();
  const parcial = (mes: number) => ctx.parcial && mes === ctx.mes;

  return (
    <Painel titulo={`Mês a mês em ${ctx.ano}`} acoes={serie ? botao : undefined} className="p-4">
      {ctx.estadoAno.status === "erro" ? (
        <p className="text-apoio text-neg">Não consegui carregar as vendas do ano: {ctx.estadoAno.mensagem}</p>
      ) : serie == null ? (
        <div aria-busy="true" className="space-y-2">
          <SkeletonBar w="30%" />
          <SkeletonBar h="h-32" delay={60} />
        </div>
      ) : (
        <GraficoOuDados
          ver={ver}
          idGrafico={idGrafico}
          idTabela={idTabela}
          grafico={
            <div className="space-y-3">
              <div>
                <p className="mb-1 text-apoio text-[var(--text-muted)]">Vendas</p>
                <MiniBarras
                  id={`vm-vend-qtd-${chave}`}
                  itens={serie.map((s) => ({ chave: String(s.mes), rotulo: rot(s.mes), valor: s.metricas.qtd, parcial: parcial(s.mes), aria: `${mesCurto(s.mes, ctx.ano)}: ${formatInt(s.metricas.qtd)} vendas` }))}
                  ariaLabel={`Vendas por mês em ${ctx.ano}`}
                  formatarEixo={(v) => formatInt(v)}
                  tooltip={(k) => {
                    const s = serie[Number(k) - 1];
                    return (
                      <>
                        <TituloTip>{nomeMesAnoCapitalizado(s.mes, ctx.ano)}{parcial(s.mes) ? " (parcial)" : ""}</TituloTip>
                        <LinhaTip rotulo="Vendas" valor={formatInt(s.metricas.qtd)} />
                        <LinhaTip rotulo="Receita" valor={formatBRL(s.metricas.receita)} />
                        <LinhaTip rotulo="Margem gerencial" valor={formatBRL(s.metricas.margem)} />
                      </>
                    );
                  }}
                />
              </div>
              <div>
                <p className="mb-1 text-apoio text-[var(--text-muted)]">Margem gerencial (R$)</p>
                <MiniBarras
                  id={`vm-vend-mg-${chave}`}
                  itens={serie.map((s) => ({ chave: String(s.mes), rotulo: rot(s.mes), valor: s.metricas.margem, parcial: parcial(s.mes), aria: `${mesCurto(s.mes, ctx.ano)}: margem ${formatBRL(s.metricas.margem)}` }))}
                  ariaLabel={`Margem gerencial por mês em ${ctx.ano}`}
                  formatarEixo={formatarEixoBRL}
                  cor="var(--pos)"
                  tooltip={(k) => {
                    const s = serie[Number(k) - 1];
                    return (
                      <>
                        <TituloTip>{nomeMesAnoCapitalizado(s.mes, ctx.ano)}{parcial(s.mes) ? " (parcial)" : ""}</TituloTip>
                        <LinhaTip rotulo="Margem gerencial" valor={formatBRL(s.metricas.margem)} />
                        <LinhaTip rotulo="Margem %" valor={fmtFrac(s.metricas.margemPct)} />
                      </>
                    );
                  }}
                />
              </div>
            </div>
          }
          tabela={
            <Tabela rotulo={`Mês a mês de ${rotuloVendedor(chave)} em ${ctx.ano}`} densa>
              <thead>
                <tr>
                  <Th>Mês</Th>
                  <Th alinhar="direita">Vendas</Th>
                  <Th alinhar="direita">Receita</Th>
                  <Th alinhar="direita">Margem gerencial</Th>
                  <Th alinhar="direita">Margem %</Th>
                </tr>
              </thead>
              <tbody>
                {serie.map((s) => (
                  <tr key={s.mes}>
                    <Td>
                      {nomeMesAnoCapitalizado(s.mes, ctx.ano)}
                      {parcial(s.mes) ? " (parcial)" : ""}
                    </Td>
                    <Td alinhar="direita">{formatInt(s.metricas.qtd)}</Td>
                    <Td alinhar="direita">{formatBRL(s.metricas.receita)}</Td>
                    <Td alinhar="direita" className={cn((s.metricas.margem ?? 0) < 0 && "text-neg")}>
                      {formatBRL(s.metricas.margem)}
                    </Td>
                    <Td alinhar="direita">{fmtFrac(s.metricas.margemPct)}</Td>
                  </tr>
                ))}
              </tbody>
            </Tabela>
          }
        />
      )}
      <p className="mt-2 text-rotulo text-[var(--text-muted)]">
        {ctx.parcial ? "Barra hachurada = mês parcial. " : ""}Meses vêm das vendas do ano (as mesmas linhas da aba MEDIA do Excel). Margem sem consignadas.
      </p>
    </Painel>
  );
}
