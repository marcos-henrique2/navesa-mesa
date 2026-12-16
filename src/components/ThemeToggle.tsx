"use client";

import { useEffect, useSyncExternalStore } from "react";
import { Sun, Moon, Monitor } from "lucide-react";
import {
  ROTULO_TEMA,
  TEMA_EVENTO,
  TEMA_KEY,
  TEMA_PADRAO,
  normalizarTema,
  proximoTema,
  temaDoEventoStorage,
  temaEhEscuro,
  type Tema,
} from "@/lib/tema";

function aplicarTema(tema: Tema) {
  const escuro = temaEhEscuro(tema, window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", escuro);
}

function lerTema(): Tema {
  try {
    return normalizarTema(localStorage.getItem(TEMA_KEY));
  } catch {
    return TEMA_PADRAO;
  }
}

// Listener pro useSyncExternalStore — escuta evento "storage" + evento custom
// disparado pelo próprio toggle pra re-render imediato em outras abas/iframes.
function subscrever(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("storage", cb);
  window.addEventListener(TEMA_EVENTO, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(TEMA_EVENTO, cb);
  };
}

/**
 * Toggle de tema com 3 estados: Escuro → Claro → Sistema → Escuro.
 * Escuro é o padrão de quem nunca escolheu; quem já salvou uma escolha mantém.
 * Persiste preferência no localStorage e sincroniza com a media query
 * `prefers-color-scheme` quando o modo "system" está ativo.
 *
 * O anti-flicker fica no script inline do layout.tsx (head). Esse componente
 * só assume controle pós-hidratação.
 *
 * Usa useSyncExternalStore pra ler localStorage como fonte da verdade externa —
 * evita anti-pattern de setState dentro de useEffect. Server snapshot retorna
 * o padrão ("dark"), o mesmo do SSR (<html class="dark">).
 */
export function ThemeToggle() {
  const tema = useSyncExternalStore<Tema>(subscrever, lerTema, () => TEMA_PADRAO);

  // Outra aba trocou o tema: o ícone já re-renderiza (subscrever), mas a classe .dark desta
  // aba também precisa mudar.
  useEffect(() => {
    const onStorage = (ev: StorageEvent) => {
      const novo = temaDoEventoStorage(ev.key, ev.newValue);
      if (novo) aplicarTema(novo);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // Re-aplica DOM quando tema=system e o SO muda
  useEffect(() => {
    if (tema !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = () => aplicarTema("system");
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, [tema]);

  const ciclar = () => {
    const proximo = proximoTema(tema);
    try {
      localStorage.setItem(TEMA_KEY, proximo);
    } catch {}
    aplicarTema(proximo);
    // Notifica useSyncExternalStore pra re-render (storage event não dispara
    // na mesma aba que escreveu).
    window.dispatchEvent(new Event(TEMA_EVENTO));
  };

  const label = ROTULO_TEMA[tema];

  return (
    <button
      type="button"
      onClick={ciclar}
      aria-label={`Tema atual: ${label}. Clique pra alternar.`}
      title={`Tema: ${label}`}
      // SSR sempre renderiza o ícone da Lua (tema padrão = escuro).
      // Após hydration, useSyncExternalStore re-renderiza com o tema real do
      // localStorage. O suppressHydrationWarning previne warning do React
      // quando o ícone difere entre SSR e client.
      suppressHydrationWarning
      className="inline-grid size-9 place-items-center rounded-[9px] text-[var(--text-muted)] transition-colors duration-[120ms] ease-out hover:bg-surf2 hover:text-[var(--text-strong)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acc"
    >
      {tema === "system" && <Monitor className="h-4 w-4" />}
      {tema === "light" && <Sun className="h-4 w-4" />}
      {tema === "dark" && <Moon className="h-4 w-4" />}
    </button>
  );
}
