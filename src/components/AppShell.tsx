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
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { DataGate } from "./DataGate";
import { ThemeToggle } from "./ThemeToggle";
import { ToastContainer } from "./ui/Toast";
import { Tooltip } from "./ui/Tooltip";
import { Botao } from "@/components/ui/Botao";
import { CommandPalette } from "./CommandPalette";
import { SyncAlertaBanner } from "./SyncAlertaBanner";
import { SyncIndicadorView, useIndicadorSync } from "./SyncIndicador";
import { ICONE_MENU } from "./icones-menu";
import { createClient } from "@/lib/supabase/client";
import { useInventoryStore } from "@/lib/store/inventoryStore";
import { useIndicadorDeslizante } from "@/lib/hooks/useIndicadorDeslizante";
import { usePapel } from "@/lib/auth/papel-contexto";
import { ROTA_SEM_ACESSO, type Papel } from "@/lib/auth/rotas";
import {
  grupoAtivo,
  linkAtivo,
  menuPrincipal,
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

/** Ícones do menu: traço 1.8, como no protótipo. */
const TRACO_ICONE = 1.8;

// Precificar (/precificar) segue fora do menu e do Ctrl+K a pedido do Marcos
// (29/09/2026) — rota e código intactos.

export function AppShell({ children, chatHabilitado }: { children: React.ReactNode; chatHabilitado: boolean }) {
  const pathname = usePathname();
  const papel = usePapel();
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

  // /login e /sem-acesso não têm shell — renderiza children direto (sem sidebar, sem DataGate).
  // Mantido após os hooks acima pra respeitar rules-of-hooks.
  if (pathname === "/login" || pathname === ROTA_SEM_ACESSO) {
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
      <a href="#conteudo" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-controle focus:bg-[var(--bg-surface)] focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-[var(--text-strong)] focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-acc">Pular para o conteúdo</a>
      {/* Sidebar desktop: fica parada enquanto a página rola (o menu rola por dentro se não couber). */}
      <aside
        aria-label="Menu lateral"
        suppressHydrationWarning
        className={cn(
          "sticky top-0 z-30 hidden h-screen shrink-0 flex-col border-r border-line bg-[var(--bg-surface)] transition-[width] duration-200 ease-out motion-reduce:transition-none md:flex",
          collapsed ? "w-[68px]" : "w-64",
        )}
      >
        <SidebarContent pathname={pathname} collapsed={collapsed} onToggle={toggle} chatHabilitado={chatHabilitado} chatLan={CHAT_LAN} indicadorSync={indicadorSync} papel={papel} />
      </aside>

      {/* Sidebar mobile (drawer) — sempre full no mobile, sem toggle */}
      {open && (
        <div className="fixed inset-0 z-40 md:hidden" onClick={() => setOpen(false)}>
          <div className="absolute inset-0 bg-[rgba(5,8,14,0.55)]" />
          <aside aria-label="Menu lateral" className="absolute inset-y-0 left-0 flex w-[272px] flex-col overflow-y-auto bg-[var(--bg-surface)] shadow-[var(--popsh)]" onClick={(e) => e.stopPropagation()}>
            <SidebarContent
              pathname={pathname}
              collapsed={false}
              onItemClick={() => setOpen(false)}
              onClose={() => {
                setOpen(false);
                abrirMenuRef.current?.focus();
              }}
              chatHabilitado={chatHabilitado}
              chatLan={CHAT_LAN}
              indicadorSync={indicadorSync}
              papel={papel}
            />
          </aside>
        </div>
      )}

      {/* Main */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Topo no celular: menu + nome + tema + usuário */}
        <header className="flex h-14 items-center gap-1.5 border-b border-line bg-[var(--bg-surface)] pl-1.5 pr-2.5 md:hidden">
          <button ref={abrirMenuRef} type="button" onClick={() => setOpen(true)} aria-label="Abrir menu" aria-expanded={open} className={BOTAO_ICONE}><Menu className="h-5 w-5" /></button>
          <span className="mr-auto font-bold text-[var(--text-strong)]">Navesa Mesa</span>
          <ThemeToggle />
          <UserMenu />
        </header>

        {/* Topo no desktop: busca (Ctrl+K), tema e usuário no canto direito */}
        <header className="hidden h-14 items-center justify-end gap-1.5 border-b border-line bg-[var(--bg-surface)] px-6 md:flex">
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
      <CommandPalette chatHabilitado={chatHabilitado} chatLan={CHAT_LAN} papel={papel} />
    </div>
  );
}

/** Botão só de ícone da casca (`.iconbtn`): 36 px, cinza, hover só de cor. */
const BOTAO_ICONE =
  "inline-grid size-9 shrink-0 place-items-center rounded-[9px] text-[var(--text-muted)] transition-colors duration-[120ms] ease-out hover:bg-surf2 hover:text-[var(--text-strong)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acc";

function SearchTrigger() {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new CustomEvent("open-command-palette"))}
      className="mr-1.5 hidden h-9 items-center gap-[9px] rounded-[9px] border border-line bg-surf2 pl-3 pr-2 text-apoio text-[var(--text-muted)] transition-[border-color,color] duration-[120ms] ease-out hover:border-line2 hover:text-[var(--text-strong)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acc md:inline-flex"
      title="Buscar (Ctrl+K)"
    >
      <Search className="h-[15px] w-[15px]" aria-hidden="true" />
      <span>Buscar…</span>
      <kbd className="rounded-[5px] border border-line2 bg-[var(--bg-surface)] px-1.5 py-1 font-mono text-[11px] font-semibold leading-none">Ctrl+K</kbd>
    </button>
  );
}

function UserMenu() {
  const router = useRouter();
  // E-mail vem da escuta de auth única do InventoryProvider (sem getUser extra).
  const email = useInventoryStore((s) => s.usuario?.email ?? null);
  const [signingOut, setSigningOut] = useState(false);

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
    <div className="flex items-center gap-1.5">
      <span className="hidden max-w-[240px] truncate px-2 text-apoio text-[var(--text-muted)] sm:inline" title={email}>
        {email}
      </span>
      <Botao tamanho="sm" onClick={handleSignOut} disabled={signingOut} title="Sair" className="rounded-[9px]">
        {signingOut ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <LogOut aria-hidden="true" />}
        <span>Sair</span>
      </Botao>
    </div>
  );
}

function SidebarContent({
  pathname,
  collapsed,
  onItemClick,
  onToggle,
  onClose,
  chatHabilitado,
  chatLan,
  indicadorSync,
  papel,
}: {
  pathname: string;
  collapsed: boolean;
  onItemClick?: () => void;
  onToggle?: () => void;
  /** Só no drawer do celular: botão de fechar ao lado do logotipo. */
  onClose?: () => void;
  chatHabilitado: boolean;
  chatLan: boolean;
  indicadorSync: IndicadorSync;
  papel: Papel | null;
}) {
  // Grupo aberto: escolha manual do usuário; sem escolha, abre se um filho está ativo.
  const [abertos, setAbertos] = useState<Record<string, boolean>>({});
  const principal = menuPrincipal(papel);
  const secundario = menuSecundario(chatHabilitado, chatLan, papel);
  // Pílula do item ativo: uma só para as duas listas, desliza entre as rotas. Ctrl+K e
  // recolher o menu reposicionam sem animar.
  const { grupoRef, indicadorRef } = useIndicadorDeslizante<HTMLDivElement>({
    chave: pathname,
    seletorAtivo: '[aria-current="page"]',
    consumirSeca: true,
  });

  const renderLink = (item: LinkMenu, opts: { aninhado?: boolean } = {}) => {
    const ativo = linkAtivo(item, pathname);
    const Icone = ICONE_MENU[item.icone];
    const classe = cn(
      "relative z-[1] flex min-h-10 w-full items-center rounded-controle text-corpo font-semibold transition-colors duration-200 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acc",
      collapsed ? "justify-center px-0" : opts.aninhado ? "gap-[11px] pl-10 pr-[11px]" : "gap-[11px] px-[11px]",
      // Ativo: texto branco sobre a pílula (que desliza por baixo). Inativo: cinza, hover de cor.
      // Antes do JS a pílula não existe: o próprio item pinta o fundo até o indicador assumir.
      ativo
        ? "bg-accfill text-white [[data-indicador-pronto]_&]:bg-transparent"
        : "text-[var(--text-muted)] hover:bg-surf2 hover:text-[var(--text-strong)]",
    );
    const conteudo = (
      <>
        {/* No modo aninhado o ícone do filho some (o grupo já tem ícone) — menu mais limpo. */}
        {(collapsed || !opts.aninhado) && <Icone className="h-[18px] w-[18px] shrink-0" strokeWidth={TRACO_ICONE} aria-hidden="true" />}
        {!collapsed && <span className="truncate">{item.label}</span>}
      </>
    );
    // Externo: navegação completa em nova aba, não rota do app (hoje nenhum item usa).
    const link = item.externo ? (
      <a href={item.href} target="_blank" rel="noopener noreferrer" onClick={onItemClick} title={item.dica} aria-label={collapsed ? item.label : undefined} className={classe}>
        {conteudo}
      </a>
    ) : (
      <Link
        href={item.href}
        onClick={onItemClick}
        aria-current={ativo ? "page" : undefined}
        title={item.dica}
        aria-label={collapsed ? item.label : undefined}
        className={classe}
      >
        {conteudo}
      </Link>
    );
    return (
      <li key={item.href}>
        {collapsed ? (
          <Tooltip content={item.dica ? `${item.label} · ${item.dica}` : item.label} side="right" focavel={false} className="flex w-full cursor-pointer">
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
        <li key={grupo.id} className="border-y border-line py-1">
          <ul className="flex flex-col gap-0.5" aria-label={grupo.label}>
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
            "relative z-[1] flex min-h-10 w-full items-center gap-[11px] rounded-controle px-[11px] text-corpo font-semibold transition-colors duration-200 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acc",
            // Grupo fechado com a página ativa dentro: tom de destaque (a pílula não tem onde ficar).
            temAtivo && !aberto ? "bg-accbg text-acc" : "text-[var(--text-muted)] hover:bg-surf2 hover:text-[var(--text-strong)]",
          )}
        >
          <Icone className="h-[18px] w-[18px] shrink-0" strokeWidth={TRACO_ICONE} aria-hidden="true" />
          <span className="truncate">{grupo.label}</span>
          <ChevronDown className={cn("ml-auto h-3.5 w-3.5 shrink-0 transition-transform duration-200 ease-out motion-reduce:transition-none", aberto && "rotate-180")} aria-hidden="true" />
        </button>
        {aberto && (
          <ul id={idLista} className="mt-0.5 flex flex-col gap-0.5">
            {grupo.filhos.map((f) => renderLink(f, { aninhado: true }))}
          </ul>
        )}
      </li>
    );
  };

  return (
    <>
      {/* Logotipo + recolher/fechar */}
      <div className={cn("flex h-[76px] shrink-0 items-center gap-2 border-b border-line", collapsed ? "justify-center px-0" : "justify-between pl-5 pr-3.5")}>
        <Link
          href="/"
          onClick={onItemClick}
          aria-label="Grupo Navesa, ir para a Visão geral"
          className="flex min-w-0 rounded-controle text-[var(--text-strong)] no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acc"
        >
          {collapsed ? (
            <span aria-hidden="true" className="grid size-[34px] place-items-center rounded-[9px] bg-accfill text-lg font-extrabold italic text-white">
              N
            </span>
          ) : (
            <Logotipo />
          )}
        </Link>
        {onToggle && !collapsed && (
          <button type="button" onClick={onToggle} className={BOTAO_ICONE} title="Recolher menu" aria-label="Recolher menu">
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
        {onClose && (
          <button type="button" onClick={onClose} className={BOTAO_ICONE} aria-label="Fechar menu">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Botão expandir (só quando colapsado) */}
      {onToggle && collapsed && (
        <div className="flex shrink-0 justify-center border-b border-line py-2">
          <button type="button" onClick={onToggle} className={BOTAO_ICONE} title="Expandir menu" aria-label="Expandir menu">
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Nav */}
      {/* Recolhido: sem overflow, senão a dica (tooltip) à direita dos ícones é cortada. Em tela
          baixa (notebook 1366×768) o menu recolhido não cabe no h-screen do aside fixo: aí rola
          por dentro (a dica é cortada, mas o item tem aria-label e Configurações fica alcançável). */}
      <nav
        aria-label="Menu principal"
        className={cn(
          "flex-1 py-3.5",
          collapsed
            ? "overflow-visible px-2.5 [@media(max-height:720px)]:overflow-x-hidden [@media(max-height:720px)]:overflow-y-auto"
            : "overflow-y-auto overflow-x-hidden px-3",
        )}
      >
        <div ref={grupoRef} className="relative">
          <span ref={indicadorRef} aria-hidden="true" className="indicador-deslizante rounded-controle bg-accfill opacity-0" />
          <ul className="flex flex-col gap-0.5">
            {principal.map((item) => (item.tipo === "grupo" ? renderGrupo(item) : renderLink(item)))}
          </ul>
          {secundario.length > 0 && (
            <ul className="mt-3 flex flex-col gap-0.5 border-t border-line pt-3">
              {secundario.map((item) => renderLink(item))}
            </ul>
          )}
        </div>
      </nav>

      {/* Rodapé: frescor do dado (ícone + texto, nunca só cor) */}
      {indicadorSync.estado !== "desconhecido" && (
        <div className={cn("shrink-0 border-t border-line py-3", collapsed ? "flex justify-center px-0" : "px-5")}>
          <SyncIndicadorView indicador={indicadorSync} compacto={collapsed} />
        </div>
      )}
    </>
  );
}

/** Logotipo em texto ("GRUPO" pequeno sobre "Navesa" em itálico extrabold), como no protótipo. */
function Logotipo() {
  return (
    <span className="flex flex-col leading-[0.9]">
      <span aria-hidden="true" className="mb-px ml-[30px] text-[9.5px] font-extrabold tracking-[0.16em]">GRUPO</span>
      <span aria-hidden="true" className="text-[30px] font-extrabold italic tracking-[-0.035em]">Navesa</span>
    </span>
  );
}

export function PageHeader({
  title,
  subtitle,
  action,
  contexto,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  /** De onde e de quando é o dado ("dados do NBS às 14:02"). Opcional; telas antigas não usam. */
  contexto?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--border-soft)] bg-[var(--bg-surface)] px-6 py-5">
      <div>
        <h1 className="text-xl font-bold text-[var(--text-strong)]">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-[var(--text-muted)]">{subtitle}</p>}
        {contexto != null && <p className="mt-1 text-apoio text-[var(--text-muted)]">{contexto}</p>}
      </div>
      {action}
    </div>
  );
}
