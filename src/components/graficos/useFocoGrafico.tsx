"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

/**
 * Foco dos gráficos do kit (`hov()` do protótipo):
 * - mouse: passar sobre um item destaca ele e esmaece os outros (opacidade .35, 150 ms) e
 *   mostra o tooltip escuro seguindo o cursor; clique = ação;
 * - teclado: Tab entra no gráfico (um item por vez, roving tabindex), setas/Home/End andam,
 *   Enter/Espaço = ação, Esc sai;
 * - toque: 1º toque fixa o foco e o tooltip; 2º toque no mesmo item = ação; tocar fora solta.
 */
export function useFocoGrafico<K extends string>({
  chaves,
  onAtivar,
}: {
  chaves: readonly K[];
  onAtivar?: (k: K) => void;
}) {
  const [foco, setFoco] = useState<K | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [rovingIdx, setRovingIdx] = useState(0);
  const pinadoRef = useRef<K | null>(null);
  const itensRef = useRef<(SVGElement | HTMLElement | null)[]>([]);
  const caixaRef = useRef<HTMLDivElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);

  const mostrar = useCallback((k: K, x: number, y: number) => {
    setFoco(k);
    setPos({ x, y });
  }, []);
  const esconder = useCallback(() => {
    if (pinadoRef.current != null) return;
    setFoco(null);
    setPos(null);
  }, []);

  // Toque fora do gráfico solta o foco fixado.
  useEffect(() => {
    const solta = (e: globalThis.PointerEvent) => {
      if (pinadoRef.current == null) return;
      if (caixaRef.current && e.target instanceof Node && caixaRef.current.contains(e.target)) return;
      pinadoRef.current = null;
      setFoco(null);
      setPos(null);
    };
    document.addEventListener("pointerdown", solta, true);
    return () => document.removeEventListener("pointerdown", solta, true);
  }, []);

  const centro = (el: Element): [number, number] => {
    const r = el.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + Math.min(r.height / 2, 30)];
  };

  const propsItem = (k: K, i: number) => ({
    ref: (el: SVGElement | HTMLElement | null) => {
      itensRef.current[i] = el;
    },
    tabIndex: i === Math.min(rovingIdx, chaves.length - 1) ? 0 : -1,
    role: (onAtivar ? "button" : "img") as "button" | "img",
    "data-foco": foco === k ? "on" : undefined,
    onPointerMove: (e: PointerEvent<Element>) => {
      if (e.pointerType === "touch") return;
      pinadoRef.current = null;
      mostrar(k, e.clientX, e.clientY);
    },
    onPointerLeave: (e: PointerEvent<Element>) => {
      if (e.pointerType === "touch") return;
      esconder();
    },
    onFocus: (e: FocusEvent<Element>) => {
      setRovingIdx(i);
      const [x, y] = centro(e.currentTarget);
      mostrar(k, x, y);
    },
    onBlur: () => {
      if (pinadoRef.current === k) pinadoRef.current = null;
      esconder();
    },
    onClick: (e: MouseEvent<Element>) => {
      const toque = (e.nativeEvent as globalThis.PointerEvent).pointerType === "touch";
      if (toque && pinadoRef.current !== k) {
        pinadoRef.current = k;
        const [x, y] = centro(e.currentTarget);
        mostrar(k, x, y);
        return;
      }
      pinadoRef.current = null;
      setFoco(null);
      setPos(null);
      onAtivar?.(k);
    },
    onKeyDown: (e: KeyboardEvent<Element>) => {
      const t = e.key;
      if (t === "Enter" || t === " ") {
        e.preventDefault();
        setPos(null);
        onAtivar?.(k);
      } else if (["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Home", "End"].includes(t)) {
        e.preventDefault();
        const j =
          t === "Home" ? 0 : t === "End" ? chaves.length - 1 : Math.max(0, Math.min(chaves.length - 1, i + (t === "ArrowRight" || t === "ArrowDown" ? 1 : -1)));
        const el = itensRef.current[j];
        if (el && "focus" in el) el.focus();
      } else if (t === "Escape") {
        (e.currentTarget as HTMLElement).blur();
      }
    },
  });

  // Tooltip: fica dentro da janela (vira para a esquerda/cima perto da borda).
  useLayoutEffect(() => {
    const el = tipRef.current;
    if (!el || pos == null) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    let x = pos.x + 14;
    let y = pos.y + 14;
    if (x + w > window.innerWidth - 8) x = pos.x - w - 14;
    if (y + h > window.innerHeight - 8) y = pos.y - h - 14;
    el.style.transform = `translate(${Math.max(8, x)}px, ${Math.max(8, y)}px)`;
  });

  return { foco, aberto: foco != null && pos != null, propsItem, caixaRef, tipRef };
}

/** Caixa escura do tooltip (tokens --tipbg/--tiptx, iguais nos dois temas). Vai no `body`. */
export function TooltipGrafico({ aberto, tipRef, children }: { aberto: boolean; tipRef: RefObject<HTMLDivElement | null>; children: ReactNode }) {
  if (!aberto || typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={tipRef}
      role="presentation"
      className="pointer-events-none fixed left-0 top-0 z-[80] min-w-[150px] max-w-[300px] rounded-[9px] border border-tipline bg-tipbg px-[11px] py-[9px] text-[12.5px] text-tiptx shadow-[var(--popsh)]"
    >
      {children}
    </div>,
    document.body,
  );
}

/** Linha "rótulo ......... valor" do tooltip, com amostra de cor opcional. */
export function LinhaTip({ rotulo, valor, cor }: { rotulo: ReactNode; valor: ReactNode; cor?: string }) {
  return (
    <div className="flex justify-between gap-4 text-tipsoft">
      <span>
        {cor && <i className="mr-1.5 inline-block size-2 rounded-[2px]" style={{ background: cor }} aria-hidden="true" />}
        {rotulo}
      </span>
      <span className="font-semibold text-tiptx tabular-nums">{valor}</span>
    </div>
  );
}

export function TituloTip({ children }: { children: ReactNode }) {
  return <b className="mb-1 block text-[13px]">{children}</b>;
}

export function DicaTip({ children }: { children: ReactNode }) {
  return <em className="mt-[5px] block text-xs not-italic text-tipacc">{children}</em>;
}
