"use client";

/**
 * Capa de movimiento de MAYA Systems (sin dependencias).
 * - Resortes reales precalculados como curvas CSS `linear()` (funcionan en transition y en Web Animations).
 * - Montaje con animación de entrada y salida (usePresence).
 * - Reordenamiento suave tipo FLIP (useFlip) para filas, chips y listas.
 * - Respeta «reducir movimiento» del sistema (las transiciones CSS ya se anulan en globals.css).
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export type SpringName = "snappy" | "smooth" | "morph" | "bouncy";

/** Curvas de resorte: snappy (botones, interruptores), smooth (alturas, paneles), morph (píldoras, menús), bouncy (rechazos). */
export const SPRING: Record<SpringName, { ease: string; ms: number }> = {
  snappy: {
    ms: 270,
    ease: "linear(0, 0.0183, 0.0656, 0.1321, 0.2099, 0.2932, 0.3776, 0.4597, 0.5375, 0.6093, 0.6744, 0.7325, 0.7834, 0.8275, 0.8651, 0.8968, 0.9231, 0.9447, 0.9621, 0.9759, 0.9866, 0.9948, 1.0008, 1.0051, 1.008, 1.0098, 1.0108, 1.0111, 1.0109, 1.0104, 1.0097, 1.0089, 1.0079, 1.007, 1.0061, 1.0052, 1.0044, 1.0037, 1.003, 1.0025, 1)",
  },
  smooth: {
    ms: 385,
    ease: "linear(0, 0.0195, 0.068, 0.1336, 0.2082, 0.2858, 0.3627, 0.4362, 0.5049, 0.5679, 0.6249, 0.6758, 0.721, 0.7608, 0.7955, 0.8257, 0.8518, 0.8743, 0.8936, 0.9101, 0.9242, 0.9362, 0.9464, 0.955, 0.9622, 0.9684, 0.9736, 0.9779, 0.9816, 0.9846, 0.9872, 0.9893, 0.9911, 0.9926, 0.9939, 0.9949, 0.9958, 0.9965, 0.9971, 0.9976, 1)",
  },
  morph: {
    ms: 375,
    ease: "linear(0, 0.0161, 0.0585, 0.1199, 0.1938, 0.2749, 0.3591, 0.4431, 0.5243, 0.601, 0.6717, 0.7358, 0.7928, 0.8427, 0.8857, 0.922, 0.9521, 0.9765, 0.9959, 1.0108, 1.0219, 1.0296, 1.0347, 1.0374, 1.0384, 1.038, 1.0364, 1.0342, 1.0314, 1.0283, 1.0251, 1.0218, 1.0187, 1.0157, 1.013, 1.0105, 1.0083, 1.0063, 1.0046, 1.0032, 1)",
  },
  bouncy: {
    ms: 685,
    ease: "linear(0, 0.0426, 0.1517, 0.3006, 0.4667, 0.632, 0.7834, 0.9121, 1.0139, 1.0875, 1.1345, 1.1581, 1.1626, 1.1528, 1.1331, 1.1079, 1.0806, 1.054, 1.0301, 1.0101, 0.9946, 0.9836, 0.9769, 0.9738, 0.9737, 0.9757, 0.9792, 0.9834, 0.9879, 0.9921, 0.9959, 0.999, 1.0014, 1.003, 1.0039, 1.0043, 1.0042, 1.0038, 1.0032, 1.0025, 1)",
  },
};

/** Estilo `transition` con resorte para propiedades concretas. */
export function springTransition(props: string[], name: SpringName = "snappy"): string {
  const { ms, ease } = SPRING[name];
  return props.map((p) => `${p} ${ms}ms ${ease}`).join(", ");
}

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return reduced;
}

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * Mantiene montado un elemento mientras sale.
 * state: "enter" (primer cuadro, aún oculto) → "open" → "exit" (animando salida) → desmontado.
 */
export function usePresence(open: boolean, exitMs = 200) {
  const [mounted, setMounted] = useState(open);
  const [state, setState] = useState<"enter" | "open" | "exit">(open ? "open" : "enter");
  useIsoLayoutEffect(() => {
    if (open) {
      setMounted(true);
      setState("enter");
      const f = requestAnimationFrame(() => requestAnimationFrame(() => setState("open")));
      return () => cancelAnimationFrame(f);
    }
    if (!mounted) return;
    setState("exit");
    const t = window.setTimeout(() => setMounted(false), prefersReducedMotion() ? 0 : exitMs);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  return { mounted, state, visible: state === "open" };
}

/**
 * Reordenamiento suave (FLIP): los hijos con `data-flip="id"` se deslizan a su nueva posición
 * cuando cambia `deps`. Funciona con filas de tabla, chips, tarjetas y listas.
 */
export function useFlip<T extends HTMLElement>(deps: unknown[], spring: SpringName = "smooth") {
  const ref = useRef<T>(null);
  const prev = useRef<Map<string, DOMRect>>(new Map());
  useIsoLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const next = new Map<string, DOMRect>();
    root.querySelectorAll<HTMLElement>("[data-flip]").forEach((el) => {
      const id = el.dataset.flip!;
      const rect = el.getBoundingClientRect();
      next.set(id, rect);
      const before = prev.current.get(id);
      if (!before || prefersReducedMotion()) return;
      const dx = before.left - rect.left;
      const dy = before.top - rect.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0, 0)" }], {
        duration: SPRING[spring].ms,
        easing: SPRING[spring].ease,
      });
    });
    prev.current = next;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return ref;
}

/** Anima la altura de un contenedor cuando su contenido cambia (paneles, listas que filtran). */
export function useAutoHeight<T extends HTMLElement>(spring: SpringName = "smooth") {
  const ref = useRef<T>(null);
  const last = useRef<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      const h = el.getBoundingClientRect().height;
      if (last.current !== null && Math.abs(last.current - h) > 2 && !prefersReducedMotion()) {
        el.animate([{ height: `${last.current}px` }, { height: `${h}px` }], { duration: SPRING[spring].ms, easing: SPRING[spring].ease });
      }
      last.current = h;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [spring]);
  return ref;
}

/** Pequeño «rechazo» lateral (valor inválido, acción no permitida). */
export function shake(el: HTMLElement | null) {
  if (!el || prefersReducedMotion()) return;
  el.animate(
    [{ transform: "translateX(0)" }, { transform: "translateX(-6px)" }, { transform: "translateX(5px)" }, { transform: "translateX(-3px)" }, { transform: "translateX(0)" }],
    { duration: 360, easing: "ease-out" },
  );
}

// Pila de capas para Esc: solo la capa de hasta arriba (menú > diálogo > panel) se cierra.
const escapeStack: (() => void)[] = [];
let escapeBound = false;
function pushEscape(fn: () => void) {
  if (!escapeBound && typeof document !== "undefined") {
    escapeBound = true;
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || !escapeStack.length || e.defaultPrevented) return;
      e.preventDefault();
      escapeStack[escapeStack.length - 1]();
    });
  }
  escapeStack.push(fn);
  return () => {
    const i = escapeStack.lastIndexOf(fn);
    if (i >= 0) escapeStack.splice(i, 1);
  };
}

/** Esc cierra esta capa solo si es la de hasta arriba. */
export function useEscape(active: boolean, onClose: () => void) {
  const cb = useRef(onClose);
  cb.current = onClose;
  useEffect(() => {
    if (!active) return;
    return pushEscape(() => cb.current());
  }, [active]);
}

/** Cierra al hacer clic afuera o con Esc. */
export function useDismiss(open: boolean, onClose: () => void, refs: React.RefObject<HTMLElement | null>[]) {
  const cb = useRef(onClose);
  cb.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (refs.every((r) => !r.current?.contains(t))) cb.current();
    };
    const pop = pushEscape(() => cb.current());
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      pop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
}

/** Atrapa el foco dentro de un diálogo y lo regresa al cerrar. */
export function useFocusTrap(active: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!active) return;
    const previous = document.activeElement as HTMLElement | null;
    const focusables = () =>
      Array.from(ref.current?.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])') ?? []).filter(
        (el) => el.offsetParent !== null,
      );
    // El panel puede montarse un cuadro después (presencia): se reintenta hasta encontrarlo.
    let frame = 0;
    let tries = 0;
    const focusFirst = () => {
      const root = ref.current;
      if (!root) {
        if (tries++ < 10) frame = requestAnimationFrame(focusFirst);
        return;
      }
      if (root.contains(document.activeElement)) return;
      const first = root.querySelector<HTMLElement>("[data-autofocus]") ?? focusables()[0] ?? root;
      if (first === root && !root.hasAttribute("tabindex")) root.setAttribute("tabindex", "-1");
      first.focus({ preventScroll: true });
    };
    focusFirst();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const list = focusables();
      if (!list.length) return;
      const [a, z] = [list[0], list[list.length - 1]];
      if (e.shiftKey && document.activeElement === a) {
        e.preventDefault();
        z.focus();
      } else if (!e.shiftKey && document.activeElement === z) {
        e.preventDefault();
        a.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKey);
      previous?.focus?.({ preventScroll: true });
    };
  }, [active]);
  return ref;
}

/** Bloquea el scroll de la página mientras hay un diálogo abierto. */
export function useScrollLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
    };
  }, [active]);
}

/** Id estable para aria-*. */
export function useStableId(prefix: string) {
  const [id] = useState(() => `${prefix}-${Math.random().toString(36).slice(2, 9)}`);
  return id;
}

/** Callback estable que siempre ve los últimos props. */
export function useEvent<A extends unknown[], R>(fn: (...a: A) => R) {
  const ref = useRef(fn);
  ref.current = fn;
  return useCallback((...a: A) => ref.current(...a), []);
}
