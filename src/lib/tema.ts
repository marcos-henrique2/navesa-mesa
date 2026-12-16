/**
 * Regras do tema (claro / escuro / sistema), sem DOM — usadas pelo script
 * anti-flash do layout e pelo ThemeToggle.
 *
 * Escuro é o padrão para quem nunca escolheu. Quem já salvou "light" ou
 * "system" em `navesa-mesa:tema` mantém a escolha.
 */

export type Tema = "dark" | "light" | "system";

export const TEMA_KEY = "navesa-mesa:tema";
export const TEMA_PADRAO: Tema = "dark";
/** Evento disparado na própria aba quando o tema muda (storage não dispara nela). */
export const TEMA_EVENTO = "navesa-mesa:tema-mudou";

export function normalizarTema(valor: string | null | undefined): Tema {
  return valor === "dark" || valor === "light" || valor === "system" ? valor : TEMA_PADRAO;
}

/** Se a tela deve ficar escura para a preferência dada. */
export function temaEhEscuro(tema: Tema, sistemaEscuro: boolean): boolean {
  return tema === "dark" || (tema === "system" && sistemaEscuro);
}

/** Ciclo do botão, igual ao protótipo: Escuro → Claro → Sistema → Escuro. */
export function proximoTema(tema: Tema): Tema {
  return tema === "dark" ? "light" : tema === "light" ? "system" : "dark";
}

/**
 * Evento `storage` (outra aba mudou o localStorage): devolve o tema a aplicar nesta aba, ou
 * `null` se o evento não é do tema. `chave === null` = `localStorage.clear()` → volta ao padrão.
 */
export function temaDoEventoStorage(chave: string | null, novoValor: string | null): Tema | null {
  if (chave !== null && chave !== TEMA_KEY) return null;
  return normalizarTema(novoValor);
}

export const ROTULO_TEMA: Record<Tema, string> = {
  dark: "Escuro",
  light: "Claro",
  system: "Sistema",
};

/**
 * Script inline do <head>: roda antes da pintura e acerta a classe .dark.
 * O SSR já manda <html class="dark"> (o padrão), então o script só precisa
 * TIRAR a classe de quem escolheu claro (ou sistema num SO claro).
 * Em try/catch porque localStorage pode lançar em modo privado.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('${TEMA_KEY}');if(t!=='dark'&&t!=='light'&&t!=='system')t='${TEMA_PADRAO}';var d=t==='dark'||(t==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);}catch(e){}})();`;
