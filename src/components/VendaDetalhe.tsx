"use client";

import { useMemo } from "react";
import Link from "next/link";
import { ArrowLeft, ShoppingCart, Banknote, Wrench, UserSquare2, Truck, Landmark, Briefcase, FileText, Gift, TrendingUp, TrendingDown, CheckCircle2, Repeat, AlertCircle, Info } from "lucide-react";
import { useInventory, nomeOuCodigo } from "@/lib/store/inventory";
import { indexarClientes, getCliente, tierRecorrencia, TIER_LABEL, type RecorrenciaTier } from "@/lib/analytics/clientes";
import { calcMargemVenda } from "@/lib/analytics/margem";
import { formatBRL, formatInt, cn, formatDecimal } from "@/lib/utils";
import { comLojaNaUrl } from "@/lib/export/vendas-matriz/lojas-painel";
import { usePodeEditar } from "@/lib/auth/papel-contexto";
import { vendaMaisRecenteDoChassi } from "@/lib/vendas/venda-mais-recente";

export function VendaDetalhe({ chassi }: { chassi: string }) {
  const { vendas, lojas, custosPorPlaca, isHydrated } = useInventory();
  // Vendedor não abre o painel por loja: volta para "Minhas vendas" (/vendas).
  const ehAdmin = usePodeEditar();

  // Carro vendido mais de uma vez: abre a venda mais recente (a mesma que a faixa do Estoque mostra).
  const venda = useMemo(() => vendaMaisRecenteDoChassi(vendas, chassi), [vendas, chassi]);
  const clienteAgg = useMemo(() => {
    if (!venda) return null;
    const idx = indexarClientes(vendas);
    return getCliente(idx, venda);
  }, [vendas, venda]);
  const margemDetail = useMemo(() => venda ? calcMargemVenda(venda, custosPorPlaca) : null, [venda, custosPorPlaca]);

  if (!isHydrated) return <p className="text-sm text-[var(--text-muted)]">Carregando…</p>;

  if (!venda) {
    return (
      <div className="rounded-lg border border-dashed border-[var(--border-base)] bg-[var(--bg-surface)] p-12 text-center">
        <p className="text-[var(--text-muted)]">Venda com chassi <span className="font-mono">{chassi}</span> não encontrada.</p>
        <Link href={ehAdmin ? "/vendas-usados-matriz" : "/vendas"} className="mt-3 inline-block rounded-md bg-purple-600 px-4 py-2 text-sm font-medium text-white hover:bg-purple-700">Voltar para vendas</Link>
      </div>
    );
  }

  const m = margemDetail!;
  const valorVenda = m.valor;
  const custoTotal = m.custo;
  const margem = m.margem;
  const margemPct = m.margemPct;
  const positiva = margem > 0;
  const temOficial = m.fonte === "oficial" && m.componentes !== null;

  // Itens da composição: 9 se temos relatório de custos, 4 caso contrário
  const itens = temOficial && m.componentes ? [
    { label: "Aquisição (Nota Fábrica − ICMS)", icon: <ShoppingCart className="h-3.5 w-3.5" />, value: m.componentes.nota_fabrica, color: "bg-blue-500" },
    { label: "(−) Ganhos indiretos", icon: <Gift className="h-3.5 w-3.5" />, value: m.componentes.ganhos_indiretos, color: "bg-emerald-500", redutor: true as const },
    { label: "Despesas de preparação", icon: <Wrench className="h-3.5 w-3.5" />, value: m.componentes.despesas_oficina, color: "bg-slate-400" },
    { label: "Frete + ICMS Frete", icon: <Truck className="h-3.5 w-3.5" />, value: m.componentes.frete, color: "bg-slate-500" },
    { label: "Floor Plan", icon: <Banknote className="h-3.5 w-3.5" />, value: m.componentes.forplan, color: "bg-purple-500" },
    { label: "Impostos (PIS+COFINS+ICMS)", icon: <Landmark className="h-3.5 w-3.5" />, value: m.componentes.impostos, color: "bg-rose-500" },
    { label: "Comissões", icon: <UserSquare2 className="h-3.5 w-3.5" />, value: m.componentes.comissoes, color: "bg-teal-500" },
    { label: "ADM", icon: <Briefcase className="h-3.5 w-3.5" />, value: m.componentes.adm, color: "bg-slate-600" },
    { label: "Despesas Gerais", icon: <FileText className="h-3.5 w-3.5" />, value: m.componentes.despesas_gerais, color: "bg-amber-500" },
  ] : [
    // Fallback sem relatório de custos
    { label: "Aquisição (estimada)", icon: <ShoppingCart className="h-3.5 w-3.5" />, value: venda.total_nota_fabrica ?? 0, color: "bg-blue-500" },
    { label: "Floor Plan (estimado)", icon: <Banknote className="h-3.5 w-3.5" />, value: venda.custo_floor_plan ?? 0, color: "bg-purple-500" },
    { label: "Despesas Gerais (estimadas)", icon: <Wrench className="h-3.5 w-3.5" />, value: venda.despesas_gerais ?? 0, color: "bg-amber-500" },
    { label: "Comissão Vendedor", icon: <UserSquare2 className="h-3.5 w-3.5" />, value: venda.comissao_vendedor ?? 0, color: "bg-teal-500" },
  ];

  return (
    <div className="space-y-6">
      <div>
        <Link href={ehAdmin ? `/vendas-usados-matriz${comLojaNaUrl("", venda.cod_empresa)}` : "/vendas"} className="inline-flex items-center gap-1 text-sm text-[var(--text-muted)] hover:text-[var(--text-strong)]">
          <ArrowLeft className="h-3 w-3" /> {ehAdmin ? "voltar para as vendas da loja" : "voltar para minhas vendas"}
        </Link>
        <div className="mt-3 flex flex-wrap items-baseline gap-3">
          <h1 className="text-2xl font-bold">{venda.marca} · {venda.modelo}</h1>
          <span className="font-mono text-sm text-[var(--text-muted)]">{venda.placa}</span>
          {venda.placa_troca && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
              <Repeat className="h-3 w-3" /> Troca: {venda.placa_troca}
            </span>
          )}
        </div>
        <p className="mt-1 text-xs text-[var(--text-muted)]">Chassi <span className="font-mono">{venda.chassi}</span></p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card title="🚗 Veículo">
          <Row label="Marca / Modelo" value={`${venda.marca ?? "—"} · ${venda.modelo}`} />
          <Row label="Placa" value={venda.placa ?? "—"} />
          <Row label="Ano fab./mod." value={`${venda.ano_fabricacao ?? "—"} / ${venda.ano_modelo ?? "—"}`} />
          <Row label="Quilometragem" value={venda.km != null ? `${formatInt(venda.km)} km` : "—"} />
          <Row label="Cor" value={venda.cor_externa ?? "—"} />
          <Row label="Renavam" value={venda.renavam ?? "—"} />
          <Row label="Loja vendedora" value={venda.empresa_nome || nomeOuCodigo(lojas, venda.cod_empresa)} />
          <Row label="Pátio" value={venda.patio ?? "—"} />
        </Card>

        <Card title="📅 Venda">
          <Row label="Data da venda" value={venda.data_venda ? new Date(venda.data_venda).toLocaleString("pt-BR") : "—"} bold />
          <Row label="Data entrada estoque" value={venda.data_entrada ? new Date(venda.data_entrada).toLocaleDateString("pt-BR") : "—"} />
          <Row label="Dias até venda" value={venda.dias_estoque !== null ? `${formatInt(venda.dias_estoque)} dias` : "—"} tone={diasTone(venda.dias_estoque)} bold />
          <Row label="Vendedor" value={venda.vendedor_nome || venda.vendedor_codigo || "—"} />
          {venda.vendedor_cpf && <Row label="CPF vendedor" value={venda.vendedor_cpf} muted />}
          {venda.financiado !== null && (
            <Row label="Financiado" value={venda.financiado ? `Sim${venda.financeira ? " · " + venda.financeira : ""}` : "Não"} />
          )}
        </Card>
      </div>

      <ClienteCard venda={venda} cliente={clienteAgg} />



      {/* Composição de custos da venda */}
      <section className="rounded-lg border border-[var(--border-soft)] bg-[var(--bg-surface)] shadow-[var(--shadow-sm)]">
        <header className="flex items-center gap-2 border-b border-[var(--border-soft)] px-5 py-3">
          <h3 className="font-semibold">💰 Composição financeira</h3>
          {temOficial ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300">
              <CheckCircle2 className="h-3 w-3" /> Oficial NBS
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:bg-amber-950/30 dark:text-amber-300">
              <Info className="h-3 w-3" /> Estimada (sem relatório de custos)
            </span>
          )}
        </header>

        <div className="grid gap-6 p-5 lg:grid-cols-[1fr,280px]">
          <div className="space-y-3">
            {itens.map((item) => {
              // denominador para barra: soma dos valores não-redutores
              const baseTotal = itens.filter(i => !("redutor" in i && i.redutor)).reduce((s, i) => s + i.value, 0) || 1;
              const pct = (item.value / baseTotal) * 100;
              const isRedutor = "redutor" in item && item.redutor;
              return (
                <div key={item.label}>
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className={cn("inline-flex items-center gap-2", isRedutor ? "text-emerald-700 font-medium" : "text-[var(--text-body)]")}>
                      {item.icon} {item.label}
                    </span>
                    <span className={cn("tabular-nums font-semibold", isRedutor && "text-emerald-700")}>
                      {isRedutor ? "−" : ""}{formatBRL(item.value)}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    <div className="h-1.5 flex-1 overflow-hidden rounded bg-[var(--bg-muted)]">
                      <div className={item.color + " h-full"} style={{ width: `${Math.min(100, pct)}%` }} />
                    </div>
                    <span className="text-xs tabular-nums text-[var(--text-muted)]" style={{ width: 48 }}>{formatDecimal(pct, 1)}%</span>
                  </div>
                </div>
              );
            })}

            <div className="border-t border-[var(--border-soft)] pt-3">
              <div className="flex items-center justify-between text-sm">
                <span className="font-semibold">Custo total {temOficial && <span className="text-[11px] font-normal text-[var(--text-muted)]">(oficial NBS)</span>}</span>
                <span className="tabular-nums font-bold">{formatBRL(custoTotal)}</span>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-[var(--border-soft)] bg-[var(--bg-muted)] p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Valor vendido</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-[var(--text-strong)]">{formatBRL(valorVenda)}</p>
            {venda.preco_venda_tabela && venda.preco_venda_tabela !== valorVenda && (
              <p className="text-[11px] text-[var(--text-muted)]">Tabela: {formatBRL(venda.preco_venda_tabela)}</p>
            )}

            <p className="mt-4 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">(−) Custo Total NBS</p>
            <p className="mt-1 text-base font-semibold tabular-nums text-[var(--text-body)]">{formatBRL(custoTotal)}</p>

            <div className="my-3 border-t border-[var(--border-base)]" />

            <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Margem NBS</p>
            <p className={cn("mt-1 flex items-center gap-1 text-2xl font-bold tabular-nums", positiva ? "text-emerald-700" : "text-red-700")}>
              {positiva ? <TrendingUp className="h-5 w-5" /> : <TrendingDown className="h-5 w-5" />}
              {formatBRL(margem)}
            </p>
            <p className={cn("text-xs tabular-nums", positiva ? "text-emerald-700" : "text-red-700")}>
              {margemPct >= 0 ? "+" : ""}{formatDecimal(margemPct, 2)}% sobre faturamento
            </p>
          </div>
        </div>

        {/* Indicador de saúde da venda */}
        <footer className={cn("border-t px-5 py-3 text-sm",
          positiva
            ? "border-green-200 bg-green-50/50 text-green-900 dark:border-green-900 dark:bg-green-950/20 dark:text-green-200"
            : "border-red-200 bg-red-50/50 text-red-900 dark:border-red-900 dark:bg-red-950/20 dark:text-red-200",
        )}>
          {positiva ? (
            <span className="inline-flex items-center gap-2"><CheckCircle2 className="h-4 w-4" /> Venda lucrativa</span>
          ) : (
            <span className="inline-flex items-center gap-2"><TrendingDown className="h-4 w-4" /> Venda no prejuízo</span>
          )}
          {venda.dias_estoque !== null && (
            <span className="ml-3 text-xs opacity-80">· {venda.dias_estoque} dias no estoque{venda.dias_estoque > 90 ? " (carro travado)" : venda.dias_estoque < 30 ? " (giro rápido)" : ""}</span>
          )}
        </footer>
      </section>
    </div>
  );
}

function diasTone(d: number | null): "good" | "warn" | "bad" | undefined {
  if (d === null) return undefined;
  if (d < 30) return "good";
  if (d < 90) return undefined;
  if (d < 180) return "warn";
  return "bad";
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-[var(--border-soft)] bg-[var(--bg-surface)] p-5">
      <h3 className="mb-3 font-semibold">{title}</h3>
      <div className="space-y-1.5 text-sm">{children}</div>
    </div>
  );
}

type ClienteAggView = NonNullable<ReturnType<typeof getCliente>>;

function ClienteCard({ venda, cliente }: { venda: NonNullable<ReturnType<typeof Object>>; cliente: ClienteAggView | null }) {
  // Não usei tipo direto da venda pra evitar ciclo de import — venda é VendaParsed
  const v = venda as { cliente_nome: string; cliente_codigo: string | null; cliente_tipo: "PF" | "PJ" | null; cliente_cidade: string | null; cliente_uf: string | null; chassi: string };
  const tier = cliente ? tierRecorrencia(cliente.totalCompras) : "unica";
  const styles = TIER_STYLES[tier];

  return (
    <section className={cn("rounded-lg border bg-[var(--bg-surface)] shadow-[var(--shadow-sm)]", styles.cardBorder)}>
      <header className={cn("flex items-center gap-2 border-b px-5 py-3", styles.headerBg, styles.cardBorder)}>
        <h3 className="font-semibold">👤 Cliente</h3>
        {cliente && cliente.totalCompras > 1 && (
          <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold", styles.badge)}>
            {styles.icon} {cliente.totalCompras} compras
          </span>
        )}
      </header>

      <div className="p-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5 text-sm">
            <Row label="Nome" value={v.cliente_nome} bold />
            {v.cliente_codigo && <Row label="CPF/CNPJ" value={v.cliente_codigo} muted />}
          </div>
          <div className="space-y-1.5 text-sm">
            <Row label="Tipo" value={v.cliente_tipo ?? "—"} />
            <Row label="Cidade / UF" value={`${v.cliente_cidade ?? "—"} / ${v.cliente_uf ?? "—"}`} />
          </div>
        </div>

        {cliente && cliente.totalCompras > 1 && (
          <div className={cn("mt-5 rounded-lg p-4", styles.alertBg)}>
            <p className={cn("flex items-center gap-2 text-sm font-semibold", styles.alertText)}>
              {styles.icon} {TIER_LABEL[tier]}
            </p>
            <p className="mt-1 text-xs text-[var(--text-body)]">
              <strong>{cliente.totalCompras}</strong> compras no total
              {cliente.diasEntrePrimeiraUltima !== null && cliente.diasEntrePrimeiraUltima > 0 && (
                <> em <strong>{cliente.diasEntrePrimeiraUltima}</strong> dias</>
              )}
              {" · "}faturamento <strong>{formatBRL(cliente.totalValor)}</strong>
            </p>

            <p className="mt-3 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Histórico de compras</p>
            <ul className="mt-1.5 divide-y divide-[var(--border-soft)]">
              {cliente.vendas.map((vv, i) => {
                const isAtual = vv.chassi === v.chassi;
                return (
                  <li key={vv.chassi} className={cn("flex items-center justify-between py-1.5 text-xs", isAtual && "font-semibold text-[var(--text-strong)]")}>
                    <span className="flex items-center gap-2">
                      <span className="tabular-nums text-[var(--text-muted)]" style={{ width: 18 }}>{i + 1}.</span>
                      {isAtual && <span className="rounded bg-[var(--text-strong)] px-1 py-0.5 text-[11px] font-bold text-[var(--bg-surface)]">ATUAL</span>}
                      <span className="font-mono">{vv.placa}</span>
                      <span className="text-[var(--text-muted)]">{vv.marca} {vv.modelo.slice(0, 40)}</span>
                    </span>
                    <span className="flex items-center gap-3">
                      <span className="text-[var(--text-muted)]">{vv.data_venda ? new Date(vv.data_venda).toLocaleDateString("pt-BR") : "—"}</span>
                      <span className="tabular-nums">{formatBRL(vv.valor_venda)}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

const TIER_STYLES: Record<RecorrenciaTier, {
  cardBorder: string; headerBg: string; badge: string; icon: React.ReactNode;
  alertBg: string; alertText: string;
}> = {
  "unica": {
    cardBorder: "border-[var(--border-soft)]", headerBg: "bg-[var(--bg-muted)]",
    badge: "bg-[var(--bg-muted)] text-[var(--text-body)]", icon: null,
    alertBg: "bg-[var(--bg-muted)]", alertText: "text-[var(--text-body)]",
  },
  "ocasional": {
    cardBorder: "border-[var(--border-soft)]", headerBg: "bg-blue-50 dark:bg-blue-950/30",
    badge: "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200", icon: <Repeat className="h-3 w-3" />,
    alertBg: "bg-blue-50 dark:bg-blue-950/30", alertText: "text-blue-900 dark:text-blue-200",
  },
  "recorrente": {
    cardBorder: "border-amber-200 dark:border-amber-900", headerBg: "bg-amber-50 dark:bg-amber-950/30",
    badge: "bg-amber-200 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200", icon: <AlertCircle className="h-3 w-3" />,
    alertBg: "bg-amber-50 dark:bg-amber-950/30", alertText: "text-amber-900 dark:text-amber-200",
  },
  "lojista-suspeito": {
    cardBorder: "border-red-300 dark:border-red-900", headerBg: "bg-red-50 dark:bg-red-950/30",
    badge: "bg-red-600 text-white", icon: <AlertCircle className="h-3 w-3" />,
    alertBg: "bg-red-50 dark:bg-red-950/30", alertText: "text-red-900 dark:text-red-200",
  },
};

function Row({ label, value, bold, muted, tone }: { label: string; value: string; bold?: boolean; muted?: boolean; tone?: "good" | "warn" | "bad" }) {
  const toneClass = tone === "good" ? "text-green-700 dark:text-green-400"
    : tone === "warn" ? "text-amber-700 dark:text-amber-400"
    : tone === "bad" ? "text-red-700 dark:text-red-400"
    : "";
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-[var(--text-muted)]">{label}</span>
      <span className={cn("text-right tabular-nums", bold && "font-semibold", muted && "text-[var(--text-body)]", toneClass)}>{value}</span>
    </div>
  );
}
