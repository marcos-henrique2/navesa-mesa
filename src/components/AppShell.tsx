"use client";
/* eslint-disable react-hooks/set-state-in-effect --
 * Hidratação SSR-safe do estado UI (sidebar collapsed + user menu email).
 * É padrão idiomático ler localStorage/Supabase dentro de useEffect e setar
 * o estado depois. Regra é conservadora demais aqui — mesmo precedente do
 * PrecificacaoBlock e FlagsVeiculo.
 */

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Menu, X, ChevronLeft, ChevronRight, ChevronDown, LogOut, Loader2, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { DataGate } from "./DataGate";
import { ThemeToggle } from "./ThemeToggle";
import { ToastContainer } from "./ui/Toast";
import { Tooltip } from "./ui/Tooltip";
import { CommandPalette } from "./CommandPalette";
import { SyncAlertaBanner } from "./SyncAlertaBanner";
import { SyncIndicadorView, useIndicadorSync } from "./SyncIndicador";
import { ICONE_MENU } from "./icones-menu";
import { createClient } from "@/lib/supabase/client";
import {
  MENU_PRINCIPAL,
  grupoAtivo,
  linkAtivo,
  menuSecundario,
  type GrupoMenu,
  type LinkMenu,
} from "@/lib/navigation/menu";
import type { IndicadorSync } from "@/lib/sync/status-sync";

const COLLAPSED_KEY = "navesa-mesa:sidebar-collapsed";
/**
 * Cérebro na LAN (UI própria): com a URL definida, "Chat IA" leva a /chat-ia, com o chat do
 * cérebro embutido (entra sem segunda senha). Só a URL é pública; o segredo do SSO é server-only.
 */
const CHAT_LAN = !!process.env.NEXT_PUBLIC_CEREBRO_LAN_URL;


// Precificar (/precificar) segue fora do menu e do Ctrl+K a pedido do Marcos
// (29/09/2026) — rota e código intactos.

export function AppShell({ children, chatHabilitado }: { children: React.ReactNode; chatHabilitado: boolean }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  // Sempre começa false (igual SSR) pra evitar hydration mismatch.
  // O valor real do localStorage é aplicado após mount via useEffect.
  const [collapsed, setCollapsed] = useState<boolean>(false);
  const [hidratado, setHidratado] = useState(false);
  // Uma consulta só pro rodapé (desktop + drawer mobile compartilham).
  const indicadorSync = useIndicadorSync();
  const abrirMenuRef = useRef<HTMLButtonElement | null>(null);

  // ESC fecha o drawer mobile e devolve o foco ao botão que o abriu.
  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      setOpen(false);
      abrirMenuRef.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  // Hidrata do localStorage só após mount (post-hydration).
  useEffect(() => {
    try {
      if (localStorage.getItem(COLLAPSED_KEY) === "true") setCollapsed(true);
    } catch {}
    setHidratado(true);
  }, []);

  // Persiste preferência (só depois de hidratar, evita escrever o default no primeiro render)
  useEffect(() => {
    if (!hidratado) return;
    try { localStorage.setItem(COLLAPSED_KEY, String(collapsed)); } catch {}
  }, [collapsed, hidratado]);

  // /login não tem shell — renderiza children direto (sem sidebar, sem DataGate).
  // Mantido após os hooks acima pra respeitar rules-of-hooks.
  if (pathname === "/login") {
    return (
      <>
        {children}
        <ToastContainer />
      </>
    );
  }

  const toggle = () => setCollapsed((c) => !c);

  return (
    <div className="flex min-h-screen bg-[var(--bg-app)]">
      <a href="#conteudo" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-[var(--bg-surface)] focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-[var(--text-strong)] focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-[var(--brand-600)]">Pular para o conteúdo</a>
      {/* Sidebar desktop */}
      <aside
        suppressHydrationWarning
        className={cn(
          "hidden md:flex flex-col border-r border-[var(--border-soft)] bg-[var(--bg-surface)] transition-[width] duration-200 ease-out",
          collapsed ? "w-16" : "w-64",
        )}
      >
        <SidebarContent pathname={pathname} collapsed={collapsed} onToggle={toggle} chatHabilitado={chatHabilitado} chatLan={CHAT_LAN} indicadorSync={indicadorSync} />
      </aside>

      {/* Sidebar mobile (drawer) — sempre full no mobile, sem toggle */}
      {open && (
        <div className="fixed inset-0 z-40 md:hidden" onClick={() => setOpen(false)}>
          <div className="absolute inset-0 bg-black/50" />
          <aside className="absolute inset-y-0 left-0 flex w-64 flex-col overflow-y-auto bg-[var(--bg-surface)] shadow-lg" onClick={(e) => e.stopPropagation()}>
            <button onClick={() => setOpen(false)} aria-label="Fechar menu" className="absolute right-3 top-3 rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-muted)]"><X className="h-5 w-5" /></button>
            <SidebarContent pathname={pathname} collapsed={false} onItemClick={() => setOpen(false)} chatHabilitado={chatHabilitado} chatLan={CHAT_LAN} indicadorSync={indicadorSync} />
          </aside>
        </div>
      )}

      {/* Main */}
      <div className="flex flex-1 flex-col min-w-0">
        {/* Topbar mobile (sidebar trigger + user) */}
        <header className="flex items-center gap-3 border-b border-[var(--border-soft)] bg-[var(--bg-surface)] px-4 py-3 md:hidden">
          <button ref={abrirMenuRef} onClick={() => setOpen(true)} aria-label="Abrir menu" aria-expanded={open} className="rounded-md p-1.5 text-[var(--text-body)] hover:bg-[var(--bg-muted)]"><Menu className="h-5 w-5" /></button>
          <span className="font-semibold text-[var(--text-strong)]">Navesa Mesa</span>
          <div className="ml-auto flex items-center gap-1"><ThemeToggle /><UserMenu /></div>
        </header>

        {/* Topbar desktop (busca + theme toggle + user no canto direito) */}
        <header className="hidden md:flex items-center justify-end gap-1 border-b border-[var(--border-soft)] bg-[var(--bg-surface)] px-6 py-2">
          <SearchTrigger />
          <ThemeToggle />
          <UserMenu />
        </header>

        {/* Alerta global: sync NBS parado/falhando (fora do DataGate — aparece mesmo carregando) */}
        <SyncAlertaBanner />

        <main id="conteudo" tabIndex={-1} className="flex-1 min-w-0 focus:outline-none"><DataGate>{children}</DataGate></main>
      </div>

      {/* Toasts globais — montado 1x no shell, fora do <main> pra não afetar layout/scroll */}
      <ToastContainer />
      {/* Command palette global — Ctrl+K em qualquer página, montado fora do DataGate */}
      <CommandPalette chatHabilitado={chatHabilitado} chatLan={CHAT_LAN} />
    </div>
  );
}

function SearchTrigger() {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new CustomEvent("open-command-palette"))}
      className="hidden md:inline-flex items-center gap-2 rounded-md border border-[var(--border-soft)] bg-[var(--bg-muted)] px-3 py-1.5 text-xs text-[var(--text-muted)] transition hover:bg-[var(--bg-app)] mr-2"
      title="Buscar (Ctrl+K)"
    >
      <Search className="h-3.5 w-3.5" />
      <span>Buscar…</span>
      <kbd className="rounded border border-[var(--border-soft)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px]">Ctrl+K</kbd>
    </button>
  );
}

function UserMenu() {
  const router = useRouter();
  const [email, setEmail] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    let mounted = true;
    supabase.auth.getUser().then(({ data }) => {
      if (mounted) setEmail(data.user?.email ?? null);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (mounted) setEmail(session?.user.email ?? null);
    });
    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  async function handleSignOut() {
    setSigningOut(true);
    const supabase = createClient();
    try {
      await supabase.auth.signOut();
      router.replace("/login");
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  }

  if (!email) return null;

  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="hidden truncate text-[var(--text-muted)] sm:inline max-w-[200px]" title={email}>
        {email}
      </span>
      <button
        type="button"
        onClick={handleSignOut}
        disabled={signingOut}
        className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-soft)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-body)] transition hover:bg-[var(--bg-muted)] hover:text-[var(--text-strong)] disabled:opacity-50"
        title="Sair"
      >
        {signingOut ? <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" /> : <LogOut className="h-3.5 w-3.5" />}
        <span>Sair</span>
      </button>
    </div>
  );
}

function SidebarContent({
  pathname,
  collapsed,
  onItemClick,
  onToggle,
  chatHabilitado,
  chatLan,
  indicadorSync,
}: {
  pathname: string;
  collapsed: boolean;
  onItemClick?: () => void;
  onToggle?: () => void;
  chatHabilitado: boolean;
  chatLan: boolean;
  indicadorSync: IndicadorSync;
}) {
  // Grupo aberto: escolha manual do usuário; sem escolha, abre se um filho está ativo.
  const [abertos, setAbertos] = useState<Record<string, boolean>>({});
  const secundario = menuSecundario(chatHabilitado, chatLan);

  const renderLink = (item: LinkMenu, opts: { aninhado?: boolean } = {}) => {
    const ativo = linkAtivo(item, pathname);
    const Icone = ICONE_MENU[item.icone];
    const classe = cn(
      "flex items-center rounded-lg text-sm font-medium transition",
      collapsed ? "justify-center px-2 py-2" : opts.aninhado ? "gap-2.5 py-1.5 pl-9 pr-3" : "gap-2.5 px-3 py-2",
      ativo
        ? "bg-gradient-to-r from-[var(--brand-50)] to-transparent text-[var(--brand-900)] shadow-sm dark:from-[var(--brand-900)]/30 dark:text-[var(--brand-100)]"
        : "text-[var(--text-body)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-strong)]",
    );
    const conteudo = (
      <>
        {/* No modo aninhado o ícone do filho some (o grupo já tem ícone) — menu mais limpo. */}
        {(collapsed || !opts.aninhado) && (
          <Icone className={cn("h-4 w-4 shrink-0", ativo ? "text-[var(--brand-700)] dark:text-[var(--brand-300)]" : "text-[var(--text-subtle)]")} aria-hidden="true" />
        )}
        {!collapsed && (
          <>
            <span className="truncate">{item.label}</span>
            {ativo && <span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--brand-600)]" aria-hidden="true" />}
          </>
        )}
      </>
    );
    // Externo: navegação completa em nova aba, não rota do app (hoje nenhum item usa).
    const link = item.externo ? (
      <a href={item.href} target="_blank" rel="noopener noreferrer" onClick={onItemClick} title={item.dica} className={classe}>
        {conteudo}
      </a>
    ) : (
      <Link href={item.href} onClick={onItemClick} aria-current={ativo ? "page" : undefined} title={item.dica} className={classe}>
        {conteudo}
      </Link>
    );
    return (
      <li key={item.href}>
        {collapsed ? (
          <Tooltip content={item.dica ? `${item.label} · ${item.dica}` : item.label} side="right" focavel={false}>
            {link}
          </Tooltip>
        ) : (
          link
        )}
      </li>
    );
  };

  const renderGrupo = (grupo: GrupoMenu) => {
    // Recolhida: filhos viram ícones soltos (com tooltip), separados por um traço fino.
    if (collapsed) {
      return (
        <li key={grupo.id} className="border-y border-[var(--border-soft)] py-1">
          <ul className="space-y-1" aria-label={grupo.label}>
            {grupo.filhos.map((f) => renderLink(f))}
          </ul>
        </li>
      );
    }
    const temAtivo = grupoAtivo(grupo, pathname);
    const aberto = abertos[grupo.id] ?? temAtivo;
    const Icone = ICONE_MENU[grupo.icone];
    const idLista = `menu-grupo-${grupo.id}`;
    return (
      <li key={grupo.id}>
        <button
          type="button"
          onClick={() => setAbertos((a) => ({ ...a, [grupo.id]: !aberto }))}
          aria-expanded={aberto}
          aria-controls={idLista}
          className={cn(
            "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition",
            temAtivo && !aberto
              ? "bg-gradient-to-r from-[var(--brand-50)] to-transparent text-[var(--brand-900)] dark:from-[var(--brand-900)]/30 dark:text-[var(--brand-100)]"
              : "text-[var(--text-body)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-strong)]",
          )}
        >
          <Icone className={cn("h-4 w-4 shrink-0", temAtivo ? "text-[var(--brand-700)] dark:text-[var(--brand-300)]" : "text-[var(--text-subtle)]")} aria-hidden="true" />
          <span className="truncate">{grupo.label}</span>
          <ChevronDown className={cn("ml-auto h-3.5 w-3.5 shrink-0 text-[var(--text-subtle)] transition-transform", aberto && "rotate-180")} aria-hidden="true" />
        </button>
        {aberto && (
          <ul id={idLista} className="mt-1 space-y-1">
            {grupo.filhos.map((f) => renderLink(f, { aninhado: true }))}
          </ul>
        )}
      </li>
    );
  };

  return (
    <>
      {/* Logo + toggle */}
      <div
        className={cn(
          "flex items-center border-b border-[var(--border-soft)] py-5",
          collapsed ? "justify-center px-2" : "justify-between px-5",
        )}
      >
        <Link href="/" onClick={onItemClick} className="flex items-center min-w-0">
          <img
            src="/logo-navesa.png"
            alt="Grupo Navesa"
            width={1081}
            height={261}
            className={cn(
              "shrink-0 object-contain dark:brightness-0 dark:invert",
              collapsed ? "h-9 w-9" : "h-10 w-auto max-w-[170px]",
            )}
          />
        </Link>
        {onToggle && !collapsed && (
          <button
            onClick={onToggle}
            className="rounded-md p-1 text-[var(--text-subtle)] transition hover:bg-[var(--bg-muted)] hover:text-[var(--text-body)]"
            title="Recolher menu"
            aria-label="Recolher menu"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Botão expandir (só quando colapsado) */}
      {onToggle && collapsed && (
        <div className="flex justify-center border-b border-[var(--border-soft)] py-2">
          <button
            onClick={onToggle}
            className="rounded-md p-1.5 text-[var(--text-subtle)] transition hover:bg-[var(--bg-muted)] hover:text-[var(--text-body)]"
            title="Expandir menu"
            aria-label="Expandir menu"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Nav */}
      <nav aria-label="Menu principal" className={cn("flex flex-1 flex-col py-4", collapsed ? "px-2" : "px-3")}>
        <ul className="space-y-1">
          {MENU_PRINCIPAL.map((item) => (item.tipo === "grupo" ? renderGrupo(item) : renderLink(item)))}
        </ul>
        <ul className="mt-4 space-y-1 border-t border-[var(--border-soft)] pt-4">
          {secundario.map((item) => renderLink(item))}
        </ul>
      </nav>

      {/* Rodapé: frescor do dado (ícone + texto, nunca só cor) */}
      {indicadorSync.estado !== "desconhecido" && (
        <div className={cn("border-t border-[var(--border-soft)] py-3", collapsed ? "flex justify-center px-2" : "px-5")}>
          <SyncIndicadorView indicador={indicadorSync} compacto={collapsed} />
        </div>
      )}
    </>
  );
}

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--border-soft)] bg-[var(--bg-surface)] px-6 py-5">
      <div>
        <h1 className="text-xl font-bold text-[var(--text-strong)]">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-[var(--text-muted)]">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}
