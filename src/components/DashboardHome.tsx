"use client";

import Link from "next/link";
import { useMemo, type CSSProperties, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Car, TrendingUp, ArrowRight, RefreshCw } from "lucide-react";
import { useInventory } from "@/lib/store/inventory";
import { agregarMargem } from "@/lib/analytics/margem";
import { classificarPatio, type StatusVeiculo } from "@/lib/inventory/status";
import { aplicarFiltrosDrillDown } from "@/lib/navigation/drill-down";
import { composicaoEstoque, contarFaixasDias } from "@/lib/visao/visao-geral";
import { usePrimeiraVisita } from "@/lib/hooks/useNumeroRolando";
import { formatBRL, formatInt, cn, formatDecimal } from "@/lib/utils";
import { Kpi } from "@/components/ui/Kpi";
import { botaoClasses } from "@/components/ui/Botao";
import { NumeroRolando } from "@/components/ui/NumeroRolando";
import { ComposicaoEstoque } from "@/components/visao/ComposicaoEstoque";
import { GraficoColunas, LinhaDica } from "@/components/visao/GraficoColunas";
import estilos from "@/components/visao/visao.module.css";
import { PageHeader } from "./AppShell";
import { AlertasOperacionais } from "./AlertasOperacionais";
import { ComparativoMesAnterior } from "./ComparativoMesAnterior";
import { HeatmapLojas } from "./HeatmapLojas";
import { ParticipacaoLojas } from "./ParticipacaoLojas";
import { UltimosDiasCard } from "./UltimosDiasCard";
import { RepassesWidget } from "./dashboard/RepassesWidget";
import { usePodeEditar } from "@/lib/auth/papel-contexto";

export function DashboardHome() {
  const { meta, veiculos, vendasMeta, vendas, custosPorPlaca, isHydrated } = useInventory();
  const podeEditar = usePodeEditar();

  // Classifica todo veículo em uma de 5 categorias (preparação alinhada com NBS = 354)
  // valor = CUSTO DE FÁBRICA (capital travado, igual NBS "Custo fábrica sem FP")
  // venda = preço de venda pedido (mostrado como referência secundária)
  const status: Record<StatusVeiculo, { qt: number; valor: number; venda: number }> = {
    disponivel: { qt: 0, valor: 0, venda: 0 },
    transito: { qt: 0, valor: 0, venda: 0 },
    preparacao: { qt: 0, valor: 0, venda: 0 },
    bloqueado: { qt: 0, valor: 0, venda: 0 },
    oficina: { qt: 0, valor: 0, venda: 0 },
    documentacao: { qt: 0, valor: 0, venda: 0 },
    outro: { qt: 0, valor: 0, venda: 0 },
  };
  for (const v of veiculos) {
    const s = classificarPatio(v.patio);
    status[s].qt++;
    status[s].valor += v.valor_aquisicao ?? 0; // custo de fábrica
    status[s].venda += v.preco_venda ?? 0;
  }
  const totalQt = veiculos.length;
  const totalRs = veiculos.reduce((s, v) => s + (v.valor_aquisicao ?? 0), 0);
  const outrosQt = status.bloqueado.qt + status.oficina.qt + status.documentacao.qt + status.outro.qt;
  const outrosRs = status.bloqueado.valor + status.oficina.valor + status.documentacao.valor + status.outro.valor;

  // Margem agregada via lib/analytics/margem.ts (fonte única da verdade)
  const aggVendas = agregarMargem(vendas, custosPorPlaca);
  const vendasValor = aggVendas.valor;
  const vendasCusto = aggVendas.custo;
  const vendasMargem = aggVendas.margem;
  const vendasTemOficial = aggVendas.qtComCustoOficial > 0;

  const semDados = isHydrated && veiculos.length === 0 && vendas.length === 0;
  // `estoque_snapshots.total_lojas` é do grupo inteiro (metadado sem RLS). Para quem vê só a
  // própria loja (vendedor), conta as lojas dos carros que ele enxerga.
  const totalLojas = podeEditar ? (meta?.total_lojas ?? 0) : new Set(veiculos.map((v) => v.cod_empresa)).size;

  // Repaginada: entrada, números contando e gráficos crescendo só na 1ª visita da sessão.
  const animar = usePrimeiraVisita("visao");
  const faixas = useMemo(() => contarFaixasDias(veiculos), [veiculos]);
  const composicao = useMemo(() => composicaoEstoque(veiculos), [veiculos]);
  const maxFaixa = Math.max(1, ...faixas.map((f) => f.qt));
  const router = useRouter();

  const dataNbs = meta?.data_geracao ?? null;
  const rolar = (valor: number) => <NumeroRolando valor={valor} formatar={formatBRL} contarDoZero={animar} />;

  return (
    <>
      <PageHeader
        title="Visão geral"
        subtitle="Resumo do estoque, vendas e atalhos para análises detalhadas"
        action={
          dataNbs ? (
            <p className="flex items-center gap-[7px] text-apoio text-[var(--text-muted)]">
              <span className="size-[7px] shrink-0 rounded-full bg-pos" aria-hidden="true" />
              {podeEditar ? "Todas as lojas" : "Sua loja"}, dados do NBS de{" "}
              {dataNbs.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
            </p>
          ) : undefined
        }
      />

      <div className="mx-auto max-w-7xl px-6 py-8 max-md:px-4">
        {semDados ? (
          <EmptyState podeEditar={podeEditar} />
        ) : (
          <div className="flex flex-col gap-4">
            {/* Alertas operacionais — no topo, sempre que houver algo */}
            <Bloco animar={animar} atraso={0}>
              <AlertasOperacionais />
            </Bloco>

            {/* Resumo dos últimos 7 dias */}
            <Bloco animar={animar} atraso={35}>
              <UltimosDiasCard dias={7} contarDoZero={animar} />
            </Bloco>

            {/* Top 5 carros pra repasse — porta de entrada principal do fluxo.
                Só admin: "Subir agora" grava em repasses (D4: vendedor sem repasse). */}
            {podeEditar && (
              <Bloco animar={animar} atraso={60}>
                <RepassesWidget />
              </Bloco>
            )}

            {/* Estoque: 4 números + composição + dias em estoque */}
            {isHydrated && veiculos.length > 0 && (
              <Bloco animar={animar} atraso={80} as="section" aria-labelledby="h-estoque">
                <SectionHeader id="h-estoque" title="Estoque atual (custo de fábrica)" link={{ href: "/veiculos", label: "Ver estoque completo" }} />
                <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
                  <Kpi
                    tom="pos"
                    rotulo="Disponível pra venda"
                    valor={rolar(status.disponivel.valor)}
                    apoio={`${formatInt(status.disponivel.qt)} carros · venda ${formatBRL(status.disponivel.venda)}`}
                  />
                  <Kpi
                    tom="warn"
                    rotulo="Em preparação"
                    valor={rolar(status.preparacao.valor)}
                    apoio={`${formatInt(status.preparacao.qt)} carros · venda ${formatBRL(status.preparacao.venda)}`}
                  />
                  <Kpi
                    tom="neutro"
                    rotulo="Em trânsito"
                    valor={rolar(status.transito.valor)}
                    apoio={`${formatInt(status.transito.qt)} carros · venda ${formatBRL(status.transito.venda)}`}
                  />
                  <Kpi
                    tom="acc"
                    rotulo="Total (custo travado)"
                    valor={rolar(totalRs)}
                    apoio={`${formatInt(totalQt)} carros em ${formatInt(totalLojas)} lojas`}
                  />
                </div>
                {outrosQt > 0 && (
                  <p className="mt-3 text-[12.5px] text-[var(--text-muted)]">
                    {status.bloqueado.qt > 0 && <>+ {formatInt(status.bloqueado.qt)} bloqueado{status.bloqueado.qt === 1 ? "" : "s"} · </>}
                    {status.oficina.qt > 0 && <>{formatInt(status.oficina.qt)} em oficina externa · </>}
                    {status.documentacao.qt > 0 && <>{formatInt(status.documentacao.qt)} com pendência de documentação · </>}
                    {status.outro.qt > 0 && <>{formatInt(status.outro.qt)} sem classificação · </>}
                    {formatBRL(outrosRs)} parados
                  </p>
                )}
                <div className="mt-3.5 grid gap-7 rounded-superficie border border-line bg-[var(--bg-surface)] p-5 lg:grid-cols-2">
                  <div>
                    <RotuloGrafico titulo="Composição do estoque" apoio="clique para ver no Estoque" />
                    <ComposicaoEstoque segmentos={composicao} revelar={animar} />
                  </div>
                  <div>
                    <RotuloGrafico titulo="Dias em estoque" apoio="clique numa faixa para ver os carros" />
                    <GraficoColunas
                      rotulo="Dias em estoque por faixa"
                      altura={120}
                      crescer={animar}
                      colunas={faixas.map((f) => {
                        const quente = f.id === "90+";
                        return {
                          chave: f.id,
                          proporcao: f.qt / maxFaixa,
                          rotuloValor: formatInt(f.qt),
                          rotuloEixo: f.rotulo,
                          cor: quente ? "var(--warnbar)" : "var(--accfill)",
                          corValor: quente ? "var(--warn)" : undefined,
                          ariaLabel: `${f.rotulo} dias: ${formatInt(f.qt)} carros. Ver no Estoque`,
                          dica: (
                            <>
                              <b>{f.rotulo} dias</b>
                              <LinhaDica rotulo="Carros" valor={formatInt(f.qt)} />
                              <LinhaDica rotulo="Custo de fábrica" valor={formatBRL(f.custo)} />
                              <em>Clique para ver no Estoque</em>
                            </>
                          ),
                          onClick: () => router.push(aplicarFiltrosDrillDown("/veiculos", f.filtros)),
                        };
                      })}
                    />
                  </div>
                </div>
              </Bloco>
            )}

            {/* Comparativo mês atual vs anterior + vendas por mês */}
            {isHydrated && vendas.length > 0 && (
              <Bloco animar={animar} atraso={80}>
                <ComparativoMesAnterior crescer={animar} />
              </Bloco>
            )}

            {/* Vendas */}
            {isHydrated && vendas.length > 0 && (
              <Bloco animar={animar} atraso={80} as="section" aria-labelledby="h-vendas">
                <SectionHeader id="h-vendas" title="Vendas no período" link={{ href: "/vendas-usados-matriz", label: "Ver vendas por loja" }} />
                <div className="grid gap-3.5 md:grid-cols-3">
                  <Kpi
                    tom="acc"
                    rotulo="Faturamento"
                    valor={rolar(vendasValor)}
                    apoio={`${formatInt(vendas.length)} vendas registradas`}
                  />
                  <Kpi
                    tom="neutro"
                    rotulo="Custo total"
                    valor={rolar(vendasCusto)}
                    apoio="aquisição + floor plan + despesas"
                  />
                  <Kpi
                    tom={vendasMargem >= 0 ? "pos" : "neg"}
                    rotulo={vendasTemOficial ? "Margem NBS" : "Margem NBS (estimada)"}
                    valor={rolar(vendasMargem)}
                    apoio={(() => {
                      const pct = vendasValor > 0 ? formatDecimal(((vendasMargem / vendasValor) * 100), 2) : "—";
                      const cobertura = aggVendas.cobertura;
                      // Só mostra cobertura quando há custos oficiais
                      if (!vendasTemOficial) return `${pct}% sobre faturamento`;
                      // Cobertura completa: omite (visualmente limpo)
                      if (cobertura >= 0.999) return `${pct}% sobre faturamento · cobertura 100%`;
                      return `${pct}% sobre faturamento · cobertura ${formatDecimal(cobertura * 100, 1)}%`;
                    })()}
                  />
                </div>
                {vendasMeta?.periodo_inicio && vendasMeta?.periodo_fim && (
                  <p className="mt-3 text-[12.5px] text-[var(--text-muted)]">
                    Período: <strong className="text-[var(--text-strong)]">{new Date(vendasMeta.periodo_inicio).toLocaleDateString("pt-BR")}</strong> →{" "}
                    <strong className="text-[var(--text-strong)]">{new Date(vendasMeta.periodo_fim).toLocaleDateString("pt-BR")}</strong>
                  </p>
                )}
              </Bloco>
            )}

            {/* Por loja: mapa de calor (estoque) + participação nas vendas, lado a lado */}
            {isHydrated && (veiculos.length > 0 || vendas.length > 0) && (
              <Bloco animar={animar} atraso={80} className="grid items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                {veiculos.length > 0 && <HeatmapLojas />}
                {vendas.length > 0 && <ParticipacaoLojas crescer={animar} />}
              </Bloco>
            )}

            {/* Atalhos */}
            <Bloco animar={animar} atraso={80} as="section" aria-labelledby="h-atalhos">
              <SectionHeader id="h-atalhos" title="Atalhos" />
              <div className="grid gap-4 md:grid-cols-2">
                <QuickCard href="/veiculos" icon={<Car aria-hidden="true" />} title="Estoque" desc={veiculos.length > 0 ? `${formatInt(veiculos.length)} veículos no estoque` : "Listagem com filtros e KPIs"} />
                {podeEditar ? (
                  <QuickCard href="/vendas-usados-matriz" icon={<TrendingUp aria-hidden="true" />} title="Vendas" desc="Painel por loja: margens, vendedores e evolução do mês" />
                ) : (
                  <QuickCard href="/vendas" icon={<TrendingUp aria-hidden="true" />} title="Minhas vendas" desc="As vendas em que você é o vendedor" />
                )}
              </div>
            </Bloco>
          </div>
        )}
      </div>
    </>
  );
}

/**
 * Bloco da pilha: aplica a entrada coreografada (fade + 6 px, defasagem `atraso`) só quando
 * `animar` (1ª visita da sessão). Sem conteúdo (filho devolveu null), some via `:empty`.
 */
function Bloco({
  animar,
  atraso,
  as: Tag = "div",
  className,
  children,
  ...rest
}: {
  animar: boolean;
  atraso: number;
  as?: "div" | "section";
  className?: string;
  children: ReactNode;
  "aria-labelledby"?: string;
}) {
  return (
    <Tag
      className={cn(estilos.bloco, animar && estilos.entra, className)}
      style={animar ? ({ "--d": `${atraso}ms` } as CSSProperties) : undefined}
      {...rest}
    >
      {children}
    </Tag>
  );
}

function SectionHeader({ id, title, link }: { id?: string; title: string; link?: { href: string; label: string } }) {
  return (
    <div className="mt-1.5 mb-2.5 flex items-center justify-between gap-2.5">
      <h2 id={id} className="text-[0.9375rem] font-bold text-[var(--text-strong)]">{title}</h2>
      {link && (
        <Link href={link.href} className="inline-flex min-h-7 items-center gap-1 text-apoio font-semibold text-acc hover:underline focus-visible:outline-2 focus-visible:outline-acc">
          {link.label} <ArrowRight className="size-[13px]" aria-hidden="true" />
        </Link>
      )}
    </div>
  );
}

function RotuloGrafico({ titulo, apoio }: { titulo: string; apoio: string }) {
  return (
    <p className="mb-2 flex flex-wrap justify-between gap-2 text-apoio">
      <span className="font-semibold text-[var(--text-strong)]">{titulo}</span>
      <span className="text-[var(--text-muted)]">{apoio}</span>
    </p>
  );
}

function QuickCard({ href, icon, title, desc }: { href: string; icon: ReactNode; title: string; desc: string }) {
  return (
    <Link
      href={href}
      className="flex items-center gap-3.5 rounded-superficie border border-line bg-[var(--bg-surface)] px-[18px] py-4 text-inherit no-underline transition-colors duration-150 ease-out hover:border-line2 focus-visible:outline-2 focus-visible:outline-acc"
    >
      <span className="grid size-[42px] shrink-0 place-items-center rounded-[11px] bg-accbg text-acc [&_svg]:size-5" aria-hidden="true">
        {icon}
      </span>
      <span className="min-w-0">
        <b className="block text-[0.9375rem] font-bold text-[var(--text-strong)]">{title}</b>
        <span className="text-apoio text-[var(--text-muted)]">{desc}</span>
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-1 text-apoio font-semibold text-acc">
        Abrir <ArrowRight className="size-[13px]" aria-hidden="true" />
      </span>
    </Link>
  );
}

function EmptyState({ podeEditar }: { podeEditar: boolean }) {
  return (
    <div className="mx-auto max-w-2xl rounded-superficie border border-dashed border-line2 bg-[var(--bg-surface)] p-12 text-center">
      <div className="mx-auto mb-4 inline-flex size-14 items-center justify-center rounded-superficie bg-accbg text-acc">
        <RefreshCw className="h-6 w-6" aria-hidden="true" />
      </div>
      <h2 className="text-xl font-bold text-[var(--text-strong)]">Ainda sem dados do NBS</h2>
      {podeEditar ? (
        <>
          <p className="mt-2 text-sm text-[var(--text-muted)]">
            Estoque e vendas chegam sozinhos pelo sync com o NBS, a cada 2h. Se nada aparecer depois disso,
            confira o status do sync em Configurações.
          </p>
          <Link href="/configuracoes" className={cn(botaoClasses({ variante: "primario" }), "mt-6")}>
            Abrir Configurações
          </Link>
        </>
      ) : (
        <p className="mt-2 text-sm text-[var(--text-muted)]">
          Nenhum veículo da sua loja nem venda sua por aqui ainda. Os dados chegam pelo sync com o NBS, a cada 2h.
        </p>
      )}
    </div>
  );
}
