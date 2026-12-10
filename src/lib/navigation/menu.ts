/**
 * Modelo do menu lateral + atalhos do Ctrl+K (puro, sem React — testável).
 *
 * Menu enxuto (decisão do Marcos, 07/12/2026; grupos achatados em 15/12/2026): Visão geral,
 * Estoque, Relatórios, Vendas, Repasses, Mesa de precificação, Conferência Auto Avaliar, Leads; depois Chat IA (se ligado) e Configurações. Insights,
 * Análise, Importação manual e Lojas saem da barra lateral mas continuam
 * acessíveis pelo Ctrl+K e pela página Configurações.
 *
 * Ícones ficam no AppShell/CommandPalette (mapa `IconeMenu` → componente).
 *
 * Por papel (docs/arquitetura/acesso-por-perfil.md §5.3): tudo passa pela MESMA allowlist do
 * proxy (`rotaPermitida` em src/lib/auth/rotas.ts). Admin vê o menu de sempre; vendedor vê
 * Visão geral, Estoque e Minhas vendas. O default dos parâmetros `papel` é "admin" (comportamento
 * de antes) só para os chamadores antigos; o AppShell sempre passa o papel da sessão.
 */

import { rotaPermitida, type Papel } from "@/lib/auth/rotas";

export type IconeMenu =
  | "visao-geral"
  | "estoque"
  | "relatorios"
  | "vendas"
  | "painel-matriz"
  | "repasses"
  | "mesa"
  | "conferencia"
  | "leads"
  | "chat"
  | "configuracoes"
  | "upload"
  | "lojas"
  | "insights"
  | "analise";

export type LinkMenu = {
  tipo: "link";
  href: string;
  label: string;
  icone: IconeMenu;
  /** Rota acende o item? Default: `path === href || path.startsWith(href + "/")`. */
  match?: (path: string) => boolean;
  /** Abre em nova aba com navegação completa (não é página do app). */
  externo?: boolean;
  /** Dica (tooltip/title) mostrada no item. */
  dica?: string;
  /**
   * Item que entra no lugar deste para o papel que não pode abrir `href` (e pode abrir o da
   * alternativa). Ex.: "Vendas" (painel) vira "Minhas vendas" para o vendedor.
   */
  alternativa?: LinkMenu;
};

export type GrupoMenu = {
  tipo: "grupo";
  id: string;
  label: string;
  icone: IconeMenu;
  filhos: LinkMenu[];
};

export type ItemMenu = LinkMenu | GrupoMenu;

/** Acende em `href` e nas subpáginas — nada de startsWith puro (`/vendas` ≠ `/vendas-usados-matriz`). */
function prefixo(href: string): (path: string) => boolean {
  return (path) => path === href || path.startsWith(`${href}/`);
}

export const MENU_PRINCIPAL: ItemMenu[] = [
  { tipo: "link", href: "/", label: "Visão geral", icone: "visao-geral", match: (p) => p === "/" },
  { tipo: "link", href: "/veiculos", label: "Estoque", icone: "estoque" },
  { tipo: "link", href: "/relatorios", label: "Relatórios", icone: "relatorios", dica: "Relatórios salvos do estoque, preenchíveis por vários admins" },
  // Sem grupos com seta (decisão do Marcos, 15/12/2026): tudo solto, um embaixo do outro.
  // Painel por loja (abas no topo). `/vendas` redireciona pra cá; o detalhe `/vendas/[chassi]` acende este item.
  {
    tipo: "link",
    href: "/vendas-usados-matriz",
    label: "Vendas",
    icone: "painel-matriz",
    match: (p) => prefixo("/vendas-usados-matriz")(p) || prefixo("/vendas")(p),
    // Vendedor não abre o painel (todas as lojas, ranking, Play Plan): vê "Minhas vendas"
    // (/vendas, as vendas em que ele é o vendedor; §5.3 do doc de acesso por perfil).
    alternativa: { tipo: "link", href: "/vendas", label: "Minhas vendas", icone: "vendas" },
  },
  { tipo: "link", href: "/repasses", label: "Repasses", icone: "repasses" },
  { tipo: "link", href: "/mesa", label: "Mesa de precificação", icone: "mesa" },
  { tipo: "link", href: "/conferencia-auto-avaliar", label: "Conferência Auto Avaliar", icone: "conferencia" },
  { tipo: "link", href: "/leads", label: "Leads", icone: "leads" },
];

/** Rotas que vivem "dentro" de Configurações (acendem o item Configurações no menu). */
export const LINKS_CONFIGURACOES: LinkMenu[] = [
  { tipo: "link", href: "/upload", label: "Importação manual", icone: "upload" },
  { tipo: "link", href: "/lojas", label: "Lojas", icone: "lojas" },
  { tipo: "link", href: "/insights", label: "Insights (legado)", icone: "insights" },
  { tipo: "link", href: "/analise", label: "Análise (legado)", icone: "analise" },
];

const ROTA_CHAT = "/chat";
/** Página do site com o Chat IA do cérebro embutido (iframe, doc cerebro-servidor §12). */
export const ROTA_CHAT_IA = "/chat-ia";
/**
 * Rota do site que confere a sessão e manda, com token de 60 s, para o cérebro na LAN em
 * nova aba. Fallback do /chat-ia ("Abrir em nova aba").
 */
export const ROTA_CHAT_LAN = "/api/cerebro/sso";
export const DICA_CHAT_LAN = "Disponível na rede da Navesa";

/**
 * Itens depois do menu principal. Com o cérebro na LAN (`chatLan`, NEXT_PUBLIC_CEREBRO_LAN_URL
 * definida) o "Chat IA" leva a /chat-ia, na mesma aba, com a UI do cérebro embutida e entrando
 * sem segunda senha; substitui o /chat antigo do site.
 */
export function menuSecundario(chatHabilitado: boolean, chatLan = false, papel: Papel | null = "admin"): LinkMenu[] {
  const itens: LinkMenu[] = [];
  if (chatLan) {
    itens.push({ tipo: "link", href: ROTA_CHAT_IA, label: "Chat IA", icone: "chat", dica: DICA_CHAT_LAN });
  } else if (chatHabilitado) {
    itens.push({ tipo: "link", href: ROTA_CHAT, label: "Chat IA", icone: "chat" });
  }
  itens.push({
    tipo: "link",
    href: "/configuracoes",
    label: "Configurações",
    icone: "configuracoes",
    match: (p) => prefixo("/configuracoes")(p) || LINKS_CONFIGURACOES.some((l) => linkAtivo(l, p)),
  });
  return itens.filter((l) => rotaPermitida(l.href, papel));
}

/**
 * Menu principal filtrado pelo papel. Link proibido cai na `alternativa` (se ela for
 * permitida) ou some. Grupo fica só com os filhos permitidos; com um filho só, vira o link
 * desse filho; sem nenhum, some.
 */
export function menuPrincipal(papel: Papel | null): ItemMenu[] {
  if (papel === "admin") return MENU_PRINCIPAL;
  const permitido = (l: LinkMenu): LinkMenu | null =>
    rotaPermitida(l.href, papel) ? l : l.alternativa && rotaPermitida(l.alternativa.href, papel) ? l.alternativa : null;
  const out: ItemMenu[] = [];
  for (const item of MENU_PRINCIPAL) {
    if (item.tipo === "link") {
      const l = permitido(item);
      if (l) out.push(l);
      continue;
    }
    const filhos = item.filhos.map(permitido).filter((f): f is LinkMenu => f !== null);
    if (filhos.length === 1) out.push(filhos[0]);
    else if (filhos.length > 1) out.push({ ...item, filhos });
  }
  return out;
}

export function linkAtivo(link: LinkMenu, path: string): boolean {
  return (link.match ?? prefixo(link.href))(path);
}

export function grupoAtivo(grupo: GrupoMenu, path: string): boolean {
  return grupo.filhos.some((f) => linkAtivo(f, path));
}

export type AtalhoPalette = { rota: string; label: string; icone: IconeMenu; externo?: boolean };

/**
 * Atalhos do Ctrl+K: TODAS as rotas do menu (inclusive as que saíram da barra
 * lateral). Se voltar a existir grupo, o rótulo do filho leva o nome do grupo
 * ("Grupo · Filho") pra busca pelo grupo achar todos.
 */
export function atalhosPalette(chatHabilitado: boolean, chatLan = false, papel: Papel | null = "admin"): AtalhoPalette[] {
  const out: AtalhoPalette[] = [];
  for (const item of menuPrincipal(papel)) {
    if (item.tipo === "link") out.push({ rota: item.href, label: item.label, icone: item.icone });
    else
      for (const f of item.filhos)
        out.push({ rota: f.href, label: f.label === item.label ? f.label : `${item.label} · ${f.label}`, icone: f.icone });
  }
  for (const l of menuSecundario(chatHabilitado, chatLan, papel)) {
    out.push({ rota: l.href, label: l.label, icone: l.icone, ...(l.externo ? { externo: true } : {}) });
  }
  for (const l of LINKS_CONFIGURACOES) {
    if (rotaPermitida(l.href, papel)) out.push({ rota: l.href, label: l.label, icone: l.icone });
  }
  return out;
}
