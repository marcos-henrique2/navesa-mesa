"use client";

import { useEffect, useMemo, useState, useRef } from "react";
import type { ReactNode, KeyboardEvent as ReactKeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { Search, Car, ShoppingCart } from "lucide-react";
import { useInventory } from "@/lib/store/inventory";
import { normalizarPlaca, placaCasa } from "@/lib/utils/placa";
import { atalhosPalette } from "@/lib/navigation/menu";
import { marcarNavegacaoSeca } from "@/lib/ui/indicador";
import { ICONE_MENU } from "./icones-menu";
import type { Papel } from "@/lib/auth/rotas";

type ResultItem =
  | { tipo: "veiculo"; chassi: string; placa: string; modelo: string; marca: string; loja: string }
  | { tipo: "venda"; chassi: string; placa: string; modelo: string; cliente: string; valor: number; data: string }
  | { tipo: "atalho"; rota: string; label: string; icone: ReactNode; externo?: boolean };


export function CommandPalette({ chatHabilitado, chatLan = false, papel }: { chatHabilitado: boolean; chatLan?: boolean; papel: Papel | null }) {
  const router = useRouter();
  const { veiculos, vendas } = useInventory();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  // Todas as rotas do menu (inclusive Insights/Análise/Lojas/Importação, que saíram
  // da barra lateral). "Chat IA" só com o cérebro ligado — ver `atalhosPalette`.
  const atalhos = useMemo<ResultItem[]>(
    () =>
      atalhosPalette(chatHabilitado, chatLan, papel).map((a) => {
        const Icone = ICONE_MENU[a.icone];
        return { tipo: "atalho", rota: a.rota, label: a.label, icone: <Icone className="h-4 w-4" />, externo: a.externo };
      }),
    [chatHabilitado, chatLan, papel],
  );

  // Abre com Ctrl+K / Cmd+K + escuta CustomEvent disparado pelo botão do header
  useEffect(() => {
    const abrir = () => {
      // Reset feito no mesmo handler que abre — evita setState dentro de effect [open]
      setQ("");
      setActiveIdx(0);
      setOpen(true);
    };
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        // Toggle: se aberto, fecha; senão, abre limpo
        setOpen((o) => {
          if (!o) {
            setQ("");
            setActiveIdx(0);
            return true;
          }
          return false;
        });
      }
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", handler);
    window.addEventListener("open-command-palette", abrir);
    return () => {
      window.removeEventListener("keydown", handler);
      window.removeEventListener("open-command-palette", abrir);
    };
  }, []);

  // Foco no input quando abre (efeito sincroniza com DOM externo — sem setState)
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(t);
  }, [open]);

  const resultados = useMemo<ResultItem[]>(() => {
    if (!q.trim()) return atalhos;
    const query = q.toLowerCase();
    // Placa tolerante a formato (antigo × Mercosul): "OYP9I91" acha "OYP-9891".
    const temPlaca = normalizarPlaca(q) !== "";
    const items: ResultItem[] = [];

    // Veículos (top 10)
    let veicQt = 0;
    for (const v of veiculos) {
      if (veicQt >= 10) break;
      const hay = `${v.placa ?? ""} ${v.chassi} ${v.modelo} ${v.marca ?? ""}`.toLowerCase();
      if (hay.includes(query) || (temPlaca && placaCasa(v.placa, q))) {
        items.push({
          tipo: "veiculo",
          chassi: v.chassi,
          placa: v.placa ?? "—",
          modelo: v.modelo,
          marca: v.marca ?? "",
          loja: `Loja ${v.cod_empresa}`,
        });
        veicQt++;
      }
    }

    // Vendas (top 10)
    let venQt = 0;
    for (const v of vendas) {
      if (venQt >= 10) break;
      const hay = `${v.placa ?? ""} ${v.chassi} ${v.modelo} ${v.cliente_nome ?? ""} ${v.vendedor_nome ?? ""}`.toLowerCase();
      if (hay.includes(query) || (temPlaca && placaCasa(v.placa, q))) {
        items.push({
          tipo: "venda",
          chassi: v.chassi,
          placa: v.placa ?? "—",
          modelo: v.modelo,
          cliente: v.cliente_nome ?? "—",
          valor: v.valor_venda ?? 0,
          data: v.data_venda ? new Date(v.data_venda).toLocaleDateString("pt-BR") : "—",
        });
        venQt++;
      }
    }

    // Atalhos que casam
    for (const a of atalhos) {
      if (a.tipo === "atalho" && a.label.toLowerCase().includes(query)) {
        items.push(a);
      }
    }

    return items.slice(0, 25);
  }, [q, veiculos, vendas, atalhos]);

  function selecionar(idx: number) {
    const r = resultados[idx];
    if (!r) return;
    setOpen(false);
    // Pelo Ctrl+K a pílula do menu pula para o item novo, sem deslizar (regra do protótipo).
    if (!(r.tipo === "atalho" && r.externo)) marcarNavegacaoSeca();
    if (r.tipo === "veiculo") {
      router.push(`/veiculos/${r.chassi}`);
    } else if (r.tipo === "venda") {
      router.push(`/vendas/${r.chassi}`);
    } else if (r.externo) {
      // Atalho externo (rota de servidor fora do app): nova aba, sem opener. O Chat IA da LAN
      // não é mais externo: vai para /chat-ia pelo router, como as outras páginas.
      window.open(r.rota, "_blank", "noopener,noreferrer");
    } else {
      router.push(r.rota);
    }
  }

  function onKeyDown(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => Math.min(i + 1, resultados.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      selecionar(activeIdx);
    }
  }

  if (!open) return null;

  // Agrupar visualmente — mantém a ordem de `resultados` pra que o índice do teclado bata
  const atalhosRes: ResultItem[] = [];
  const veiculosRes: ResultItem[] = [];
  const vendasRes: ResultItem[] = [];
  // Mapeia cada item agrupado de volta pro índice original em `resultados`
  const idxMap = new Map<ResultItem, number>();
  resultados.forEach((r, i) => idxMap.set(r, i));
  for (const r of resultados) {
    if (r.tipo === "atalho") atalhosRes.push(r);
    else if (r.tipo === "veiculo") veiculosRes.push(r);
    else vendasRes.push(r);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 pt-[10vh]"
      onClick={() => setOpen(false)}
      role="dialog"
      aria-label="Pesquisa global"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-xl border border-[var(--border-soft)] bg-[var(--bg-surface)] shadow-lg overflow-hidden"
      >
        <div className="flex items-center gap-2 border-b border-[var(--border-soft)] px-4 py-3">
          <Search className="h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => { setQ(e.target.value); setActiveIdx(0); }}
            onKeyDown={onKeyDown}
            placeholder="Buscar carros, vendas, clientes, vendedores…"
            aria-label="Buscar carros, vendas, clientes e vendedores"
            className="flex-1 bg-transparent text-sm outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-600)] rounded placeholder:text-[var(--text-subtle)] text-[var(--text-strong)]"
          />
          <kbd className="rounded bg-[var(--bg-muted)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)]">ESC</kbd>
        </div>

        <div className="max-h-[60vh] overflow-y-auto">
          {resultados.length === 0 && (
            <div className="p-6 text-center text-sm text-[var(--text-muted)]">
              Nada encontrado pra &quot;{q}&quot;
            </div>
          )}

          {atalhosRes.length > 0 && (
            <Section title="Atalhos">
              {atalhosRes.map((r) => {
                if (r.tipo !== "atalho") return null;
                const idx = idxMap.get(r) ?? 0;
                return (
                  <Item
                    key={`a-${r.rota}`}
                    active={idx === activeIdx}
                    onClick={() => selecionar(idx)}
                    icone={r.icone}
                    title={r.label}
                  />
                );
              })}
            </Section>
          )}

          {veiculosRes.length > 0 && (
            <Section title={`Carros no estoque (${veiculosRes.length})`}>
              {veiculosRes.map((r) => {
                if (r.tipo !== "veiculo") return null;
                const idx = idxMap.get(r) ?? 0;
                return (
                  <Item
                    key={`v-${r.chassi}`}
                    active={idx === activeIdx}
                    onClick={() => selecionar(idx)}
                    icone={<Car className="h-4 w-4" />}
                    title={`${r.marca} ${r.modelo}`.trim()}
                    sub={`${r.placa} · ${r.loja}`}
                  />
                );
              })}
            </Section>
          )}

          {vendasRes.length > 0 && (
            <Section title={`Vendas (${vendasRes.length})`}>
              {vendasRes.map((r) => {
                if (r.tipo !== "venda") return null;
                const idx = idxMap.get(r) ?? 0;
                return (
                  <Item
                    key={`s-${r.chassi}`}
                    active={idx === activeIdx}
                    onClick={() => selecionar(idx)}
                    icone={<ShoppingCart className="h-4 w-4" />}
                    title={r.modelo}
                    sub={`${r.cliente} · ${r.data} · R$ ${r.valor.toLocaleString("pt-BR")}`}
                  />
                );
              })}
            </Section>
          )}
        </div>

        <div className="border-t border-[var(--border-soft)] px-4 py-2 text-[11px] text-[var(--text-muted)] flex gap-3">
          <span><kbd className="rounded bg-[var(--bg-muted)] px-1 py-0.5">↑↓</kbd> navegar</span>
          <span><kbd className="rounded bg-[var(--bg-muted)] px-1 py-0.5">enter</kbd> abrir</span>
          <span className="ml-auto"><kbd className="rounded bg-[var(--bg-muted)] px-1 py-0.5">ctrl+k</kbd> abre essa busca</span>
        </div>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="py-1">
      <div className="px-4 py-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">{title}</div>
      {children}
    </div>
  );
}

function Item({ active, onClick, icone, title, sub }: {
  active: boolean;
  onClick: () => void;
  icone: ReactNode;
  title: string;
  sub?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={(e) => e.currentTarget.focus()}
      className={
        "flex w-full items-center gap-3 px-4 py-2 text-left text-sm transition " +
        (active ? "bg-[var(--bg-muted)]" : "hover:bg-[var(--bg-muted)]")
      }
    >
      <span className="text-[var(--text-muted)]">{icone}</span>
      <span className="flex-1 min-w-0">
        <span className="block truncate text-[var(--text-strong)]">{title}</span>
        {sub && <span className="block truncate text-xs text-[var(--text-muted)]">{sub}</span>}
      </span>
    </button>
  );
}
