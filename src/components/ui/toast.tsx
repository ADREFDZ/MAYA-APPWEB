"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { cn } from "./cn";
import { SPRING, prefersReducedMotion } from "@/lib/motion";
import { useTr } from "@/lib/i18n/client";
import { UI } from "@/lib/i18n/phrases/ui";

type Tone = "ok" | "danger" | "info" | "warning" | "loading";
type ToastAction = { label: string; onClick: () => void };
type ToastData = { id: string; tone: Tone; text: string; detail?: string; action?: ToastAction; duration: number; leaving?: boolean; dx?: number };
type Opts = { tone?: Tone; detail?: string; action?: ToastAction; duration?: number; id?: string };

export type ToastApi = {
  /** Muestra (o actualiza si ya existe ese id). Devuelve el id. */
  show: (text: string, opts?: Opts) => string;
  ok: (text: string, opts?: Omit<Opts, "tone">) => string;
  error: (text: string, opts?: Omit<Opts, "tone">) => string;
  info: (text: string, opts?: Omit<Opts, "tone">) => string;
  loading: (text: string) => string;
  /** Transforma un aviso existente (p. ej. «Guardando…» → «Guardado»). */
  update: (id: string, text: string, opts?: Opts) => void;
  dismiss: (id: string) => void;
  /** «Guardando…» mientras corre la promesa; luego éxito o error en el mismo aviso. */
  promise: <T>(p: Promise<T>, msgs: { loading: string; success: string | ((v: T) => string); error: string | ((e: unknown) => string) }) => Promise<T>;
};

const ToastContext = createContext<ToastApi | null>(null);
const VISIBLE = 3;
const GAP = 8;
const PEEK = 12;
const DEFAULT_MS: Record<Tone, number> = { ok: 4500, info: 4500, warning: 6000, danger: 7000, loading: 0 };

/**
 * Pila de avisos abajo a la derecha. Los nuevos suben desde abajo; los anteriores se asoman detrás
 * y se abren en abanico al pasar el mouse. Se descartan deslizando a la derecha. El tiempo se pausa
 * con el mouse encima, con foco o con la pestaña oculta. No son las notificaciones de la campana.
 */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const tr = useTr(UI);
  const [toasts, setToasts] = useState<ToastData[]>([]);
  const [hover, setHover] = useState(false);
  const [hidden, setHidden] = useState(false);
  const heights = useRef<Record<string, number>>({});
  const [, force] = useState(0);
  const seq = useRef(0);

  useEffect(() => {
    const on = () => setHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);

  const dismiss = useCallback((id: string) => {
    setToasts((t) => t.map((x) => (x.id === id ? { ...x, leaving: true } : x)));
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), prefersReducedMotion() ? 0 : 220);
  }, []);

  const show = useCallback<ToastApi["show"]>((text, opts = {}) => {
    const tone = opts.tone ?? "info";
    const id = opts.id ?? `t${++seq.current}`;
    const data: ToastData = { id, tone, text, detail: opts.detail, action: opts.action, duration: opts.duration ?? DEFAULT_MS[tone] };
    setToasts((t) => {
      const exists = t.some((x) => x.id === id);
      const next = exists ? t.map((x) => (x.id === id ? { ...data, leaving: false } : x)) : [data, ...t];
      return next.slice(0, 12);
    });
    return id;
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      show,
      ok: (text, o) => show(text, { ...o, tone: "ok" }),
      error: (text, o) => show(text, { ...o, tone: "danger" }),
      info: (text, o) => show(text, { ...o, tone: "info" }),
      loading: (text) => show(text, { tone: "loading" }),
      update: (id, text, o) => void show(text, { ...o, id }),
      dismiss,
      promise: async (p, m) => {
        const id = show(m.loading, { tone: "loading" });
        try {
          const v = await p;
          show(typeof m.success === "function" ? m.success(v) : m.success, { id, tone: "ok" });
          return v;
        } catch (e) {
          show(typeof m.error === "function" ? m.error(e) : m.error, { id, tone: "danger" });
          throw e;
        }
      },
    }),
    [show, dismiss],
  );

  const live = toasts.filter((t) => !t.leaving);
  const frontH = heights.current[live[0]?.id] ?? 56;
  const offsets: number[] = [];
  let acc = 0;
  for (const t of toasts) {
    offsets.push(acc);
    if (!t.leaving) acc += (heights.current[t.id] ?? 56) + GAP;
  }
  const expanded = hover && live.length > 1;
  const stackH = expanded ? Math.max(0, acc - GAP) : frontH + Math.min(live.length - 1, VISIBLE - 1) * PEEK;

  return (
    <ToastContext.Provider value={api}>
      {children}
      <section
        aria-label={tr("Avisos (Alt+T)")}
        aria-live="polite"
        onPointerEnter={() => setHover(true)}
        onPointerLeave={() => setHover(false)}
        onFocus={() => setHover(true)}
        onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setHover(false)}
        className="pointer-events-none fixed bottom-24 right-4 z-[100] w-[min(360px,calc(100vw-2rem))] md:bottom-5 md:right-5"
        style={{ height: live.length ? stackH : 0, transition: `height ${SPRING.smooth.ms}ms ${SPRING.smooth.ease}` }}
      >
        {toasts.map((t, i) => {
          const liveIndex = live.indexOf(t);
          return (
            <ToastItem
              key={t.id}
              toast={t}
              index={liveIndex < 0 ? 0 : liveIndex}
              expanded={expanded}
              offset={offsets[i]}
              frontH={frontH}
              paused={hover || hidden}
              onHeight={(h) => {
                if (heights.current[t.id] !== h) {
                  heights.current[t.id] = h;
                  force((n) => n + 1);
                }
              }}
              onDismiss={() => dismiss(t.id)}
            />
          );
        })}
      </section>
      <AltT />
    </ToastContext.Provider>
  );
}

/** Alt+T lleva el foco a la pila de avisos. */
function AltT() {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === "t") (document.querySelector('section[aria-label^="Avisos"] button') as HTMLElement | null)?.focus();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
  return null;
}

function Icon({ tone }: { tone: Tone }) {
  if (tone === "loading")
    return (
      <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center">
        <span className="size-3.5 animate-spin rounded-full border-2 border-(--maya-cool-gray-1) border-t-(--maya-neutral-black)" />
      </span>
    );
  const bg = tone === "ok" ? "bg-ok/15 text-ok" : tone === "danger" ? "bg-danger/15 text-danger" : tone === "warning" ? "bg-warning/15 text-warning" : "bg-(--surface-subtle) text-(--ink-muted)";
  return (
    <span key={tone} className={cn("mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full", bg)} style={{ animation: `maya-pop ${SPRING.morph.ms}ms ${SPRING.morph.ease}` }}>
      <svg className="size-3.5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.3" aria-hidden>
        {tone === "ok" ? (
          <path d="M5 10.5l3 3 7-7" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="16" style={{ animation: "maya-draw 280ms 80ms ease-out both" }} />
        ) : tone === "info" ? (
          <path d="M10 9v5m0-8h.01" strokeLinecap="round" />
        ) : (
          <path d="M10 6v5m0 3h.01" strokeLinecap="round" />
        )}
      </svg>
    </span>
  );
}

function ToastItem({
  toast,
  index,
  expanded,
  offset,
  frontH,
  paused,
  onHeight,
  onDismiss,
}: {
  toast: ToastData;
  index: number;
  expanded: boolean;
  offset: number;
  frontH: number;
  paused: boolean;
  onHeight: (h: number) => void;
  onDismiss: () => void;
}) {
  const tr = useTr(UI);
  const ref = useRef<HTMLDivElement>(null);
  const [entered, setEntered] = useState(false);
  const [drag, setDrag] = useState(0);
  const start = useRef<{ x: number; t: number } | null>(null);
  const remaining = useRef(toast.duration);
  const textKey = `${toast.tone}:${toast.text}`;

  useLayoutEffect(() => {
    if (ref.current) onHeight(ref.current.scrollHeight);
  });
  useEffect(() => {
    const f = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(f);
  }, []);
  // Reinicia el tiempo si el aviso cambia (update)
  useEffect(() => {
    remaining.current = toast.duration;
  }, [textKey, toast.duration]);
  // Temporizador con pausa
  useEffect(() => {
    if (!toast.duration || paused || toast.leaving) return;
    const began = performance.now();
    const t = window.setTimeout(onDismiss, remaining.current);
    return () => {
      window.clearTimeout(t);
      remaining.current -= performance.now() - began;
    };
  }, [paused, textKey, toast.duration, toast.leaving, onDismiss]);

  const hiddenBehind = !expanded && index >= VISIBLE;
  const y = !entered ? 16 : expanded ? -offset : -index * PEEK;
  const scale = !entered ? 0.96 : expanded ? 1 : 1 - index * 0.05;
  const leavingX = toast.leaving ? Math.max(drag, 0) + (drag > 0 ? 160 : 0) : drag;

  return (
    <div
      ref={ref}
      role={toast.tone === "danger" ? "alert" : "status"}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest("button")) return;
        start.current = { x: e.clientX, t: performance.now() };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!start.current) return;
        const dx = e.clientX - start.current.x;
        setDrag(dx > 0 ? dx : dx / 5); // a la izquierda, con resistencia
      }}
      onPointerUp={() => {
        if (!start.current) return;
        const v = drag / Math.max(1, performance.now() - start.current.t);
        start.current = null;
        if (drag > 80 || v > 0.5) onDismiss();
        else setDrag(0);
      }}
      className="pointer-events-auto absolute bottom-0 right-0 flex w-full touch-none select-none items-start gap-3 overflow-hidden rounded-2xl border border-(--border-card) bg-white px-4 py-3 text-sm text-(--ink) shadow-(--shadow-floating)"
      style={{
        zIndex: 50 - index,
        height: !expanded && index > 0 ? frontH : undefined,
        opacity: toast.leaving || hiddenBehind || !entered ? 0 : 1,
        transform: `translate(${leavingX}px, ${toast.leaving ? y + 8 : y}px) scale(${scale})`,
        transformOrigin: "bottom center",
        transition: start.current
          ? "none"
          : toast.leaving
            ? "opacity 200ms ease, transform 220ms ease-in"
            : `opacity 200ms ease, transform ${SPRING.morph.ms}ms ${SPRING.morph.ease}, height ${SPRING.smooth.ms}ms ${SPRING.smooth.ease}`,
      }}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3" style={{ opacity: !expanded && index > 0 ? 0 : 1, transition: "opacity 150ms ease" }}>
        <Icon tone={toast.tone} />
        <div key={textKey} className="min-w-0 flex-1" style={{ animation: "maya-rise 220ms ease-out" }}>
          <p className="leading-snug">{toast.text}</p>
          {toast.detail && <p className="mt-0.5 text-xs text-(--ink-muted)">{toast.detail}</p>}
        </div>
        {toast.action && (
          <button
            type="button"
            onClick={() => {
              toast.action!.onClick();
              onDismiss();
            }}
            className="shrink-0 rounded-full bg-(--surface-subtle) px-3 py-1 text-xs font-medium text-(--ink) hover:brightness-95"
          >
            {toast.action.label}
          </button>
        )}
        <button type="button" onClick={onDismiss} aria-label={tr("Cerrar aviso")} className="-mr-1 shrink-0 text-(--ink-muted) hover:text-(--ink)">
          <svg className="size-4" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
            <path d="M6 6l8 8M14 6l-8 8" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      <style>{`@keyframes maya-draw{from{stroke-dashoffset:16}to{stroke-dashoffset:0}}@keyframes maya-pop{from{transform:scale(.6);opacity:0}to{transform:none;opacity:1}}@keyframes maya-rise{from{opacity:0;transform:translateY(4px);filter:blur(2px)}to{opacity:1;transform:none;filter:none}}`}</style>
    </div>
  );
}

/** Usar dentro del área de trabajo. Fuera del proveedor no hace nada (no rompe la página). */
export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  return (
    ctx ?? {
      show: () => "",
      ok: () => "",
      error: () => "",
      info: () => "",
      loading: () => "",
      update: () => {},
      dismiss: () => {},
      promise: (p) => p,
    }
  );
}
