"use client";

import { cloneElement, isValidElement, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "./cn";
import { SPRING, prefersReducedMotion, useStableId } from "@/lib/motion";
import { useTr } from "@/lib/i18n/client";
import { UI } from "@/lib/i18n/phrases/ui";

// ---------------------------------------------------------------------------
// Switch
// ---------------------------------------------------------------------------
/** Interruptor: al presionar, la perilla se estira hacia el otro lado; al soltar cruza con resorte. */
export function Switch({
  checked,
  onChange,
  disabled,
  label,
  size = "md",
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  label: string;
  size?: "sm" | "md";
}) {
  const [pressed, setPressed] = useState(false);
  const track = size === "sm" ? { w: 36, h: 20, k: 16 } : { w: 44, h: 24, k: 20 };
  const knobW = pressed ? track.k + 6 : track.k;
  const left = checked ? track.w - knobW - 2 : 2;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onPointerDown={() => setPressed(true)}
      onPointerUp={() => setPressed(false)}
      onPointerLeave={() => setPressed(false)}
      onKeyDown={(e) => e.key === " " && setPressed(true)}
      onKeyUp={() => setPressed(false)}
      onClick={() => onChange(!checked)}
      className={cn("relative shrink-0 rounded-full transition-colors duration-200 disabled:opacity-50", checked ? "bg-ok" : "bg-(--maya-cool-gray-1)")}
      style={{ width: track.w, height: track.h }}
    >
      <span
        aria-hidden
        className="absolute rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.18)]"
        style={{
          top: 2,
          height: track.k,
          width: knobW,
          left,
          transition: `left ${SPRING.snappy.ms}ms ${SPRING.snappy.ease}, width ${SPRING.snappy.ms}ms ${SPRING.snappy.ease}`,
        }}
      />
    </button>
  );
}

// ---------------------------------------------------------------------------
// SearchField
// ---------------------------------------------------------------------------
/** Buscador con botón para limpiar en un espacio reservado (el texto no brinca). Esc limpia. */
export function SearchField({
  value,
  onChange,
  placeholder,
  label,
  className,
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  label: string;
  className?: string;
  autoFocus?: boolean;
}) {
  const tr = useTr(UI);
  const input = useRef<HTMLInputElement>(null);
  const has = value.length > 0;
  return (
    <div className={cn("relative w-full", className)}>
      <svg className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-(--ink-muted)" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden>
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" strokeLinecap="round" />
      </svg>
      <input
        ref={input}
        type="search"
        value={value}
        autoFocus={autoFocus}
        aria-label={label}
        placeholder={placeholder ?? tr("Buscar…")}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && has && (e.preventDefault(), onChange(""))}
        className="h-10 w-full rounded-full border border-(--border-card) bg-white pl-10 pr-10 text-sm text-(--ink) outline-none transition-shadow placeholder:text-(--ink-muted) focus:border-(--maya-neutral-black)/30 focus:ring-2 focus:ring-(--maya-neutral-black)/10 [&::-webkit-search-cancel-button]:hidden"
      />
      <button
        type="button"
        aria-label={tr("Limpiar búsqueda")}
        tabIndex={has ? 0 : -1}
        onClick={() => {
          onChange("");
          input.current?.focus();
        }}
        className="absolute right-2 top-1/2 flex size-6 items-center justify-center rounded-full bg-(--surface-subtle) text-(--ink-muted) hover:text-(--ink) active:scale-95"
        style={{
          transform: `translateY(-50%) scale(${has ? 1 : 0.8})`,
          opacity: has ? 1 : 0,
          filter: has ? "blur(0)" : "blur(2px)",
          pointerEvents: has ? "auto" : "none",
          transition: `transform ${SPRING.snappy.ms}ms ${SPRING.snappy.ease}, opacity 150ms ease, filter 150ms ease`,
        }}
      >
        <svg className="size-3" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
          <path d="M6 6l8 8M14 6l-8 8" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// HoldButton
// ---------------------------------------------------------------------------
/**
 * Botón que se confirma manteniéndolo presionado (borrar, acciones irreversibles).
 * El relleno avanza mientras se sostiene; si se suelta antes, regresa con resorte; al completar dibuja una palomita.
 */
export function HoldButton({
  children,
  onConfirm,
  duration = 1200,
  tone = "danger",
  doneLabel = "Listo",
  className,
  disabled,
  icon = false,
  label,
}: {
  children: React.ReactNode;
  onConfirm: () => void;
  duration?: number;
  tone?: "danger" | "default";
  doneLabel?: React.ReactNode;
  className?: string;
  disabled?: boolean;
  /** Botón redondo con solo un ícono (quitar una foto o un archivo). Pide `label` para lectores de pantalla. */
  icon?: boolean;
  label?: string;
}) {
  const tr = useTr(UI);
  const [holding, setHolding] = useState(false);
  const [done, setDone] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  function start() {
    if (disabled || done) return;
    setHolding(true);
    timer.current = window.setTimeout(() => {
      setHolding(false);
      setDone(true);
      navigator.vibrate?.(15);
      onConfirm();
      window.setTimeout(() => setDone(false), 1400);
    }, duration);
  }
  function stop() {
    window.clearTimeout(timer.current);
    setHolding(false);
  }
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const danger = tone === "danger";
  return (
    <button
      type="button"
      disabled={disabled}
      onPointerDown={start}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onKeyDown={(e) => (e.key === " " || e.key === "Enter") && !e.repeat && start()}
      onKeyUp={stop}
      onContextMenu={(e) => e.preventDefault()}
      aria-label={label ? tr("{children} (mantén presionado)", { children: label }) : typeof children === "string" ? tr("{children} (mantén presionado)", { children: children }) : undefined}
      title={tr("Mantén presionado para confirmar")}
      style={{ touchAction: "manipulation", WebkitTouchCallout: "none" }}
      className={cn(
        "relative inline-flex select-none items-center justify-center overflow-hidden rounded-full border font-medium transition-transform active:scale-[0.97] disabled:opacity-40",
        icon ? "size-7 bg-white text-xs" : "h-8 px-4 text-xs",
        danger ? "border-danger/40 text-danger" : "border-(--border-card) text-(--ink)",
        className,
      )}
    >
      <span
        aria-hidden
        className={cn("absolute inset-y-0 left-0", danger ? "bg-danger/15" : "bg-(--surface-subtle)")}
        style={{
          width: holding || done ? "100%" : "0%",
          transition: holding ? `width ${duration}ms linear` : done ? "none" : `width ${SPRING.smooth.ms}ms ${SPRING.smooth.ease}`,
        }}
      />
      <span className="relative flex items-center gap-1.5">
        {done && (
          <svg className="size-3.5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden>
            <path d="M5 10.5l3 3 7-7" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="16" style={{ animation: "maya-draw 260ms ease-out both" }} />
          </svg>
        )}
        {icon ? (done ? null : children) : done ? doneLabel : holding ? tr("Sigue presionando…") : children}
      </span>
      <style>{`@keyframes maya-draw{from{stroke-dashoffset:16}to{stroke-dashoffset:0}}`}</style>
    </button>
  );
}

// ---------------------------------------------------------------------------
// Tooltip
// ---------------------------------------------------------------------------
let lastTooltipClose = 0;

/**
 * Etiqueta breve al pasar el mouse o enfocar. Abre a los 250 ms; si acabas de ver otra, abre al instante.
 * Envuelve un solo elemento (botón, ícono, punto de alerta).
 */
export function Tooltip({ content, children, side = "top" }: { content: React.ReactNode; children: React.ReactElement; side?: "top" | "bottom" }) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [shown, setShown] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const id = useStableId("tip");

  function show(e: React.SyntheticEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const instant = performance.now() - lastTooltipClose < 300;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(
      () => {
        setRect(r);
        requestAnimationFrame(() => setShown(true));
      },
      instant ? 0 : 250,
    );
  }
  function hide() {
    window.clearTimeout(timer.current);
    if (rect) lastTooltipClose = performance.now();
    setShown(false);
    setRect(null);
  }
  if (!content || !isValidElement(children)) return children;
  const child = children as React.ReactElement<Record<string, unknown>>;
  const instantFade = performance.now() - lastTooltipClose < 300 || prefersReducedMotion();

  return (
    <>
      {cloneElement(child, {
        onPointerEnter: show,
        onPointerLeave: hide,
        onFocus: show,
        onBlur: hide,
        "aria-describedby": rect ? id : undefined,
      })}
      {rect &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            id={id}
            role="tooltip"
            className="pointer-events-none fixed z-[95] max-w-64 rounded-lg bg-(--maya-neutral-black) px-2.5 py-1.5 text-xs leading-snug !text-white shadow-(--shadow-floating)"
            style={{
              left: rect.left + rect.width / 2,
              top: side === "top" ? rect.top - 8 : rect.bottom + 8,
              opacity: shown ? 1 : 0,
              transform: `translate(-50%, ${side === "top" ? "-100%" : "0"}) translateY(${shown || instantFade ? 0 : side === "top" ? 3 : -3}px) scale(${shown || instantFade ? 1 : 0.97})`,
              transition: `opacity 120ms ease, transform ${SPRING.snappy.ms}ms ${SPRING.snappy.ease}`,
              whiteSpace: "pre-line",
            }}
          >
            {content}
          </div>,
          document.body,
        )}
    </>
  );
}

// ---------------------------------------------------------------------------
// SaveBar (ADR-084)
// ---------------------------------------------------------------------------
/**
 * Barra de guardar: aparece abajo solo cuando hay cambios (`changes` > 0 o `true`). Mientras se ve, salir de la
 * página o recargar pregunta antes. Para configuración y formularios largos.
 */
export function SaveBar({
  changes,
  onSave,
  onDiscard,
  saving,
  saveLabel,
}: {
  changes: number | boolean;
  onSave: () => void;
  onDiscard: () => void;
  saving?: boolean;
  saveLabel?: string;
}) {
  const tr = useTr(UI);
  const show = typeof changes === "number" ? changes > 0 : changes;
  useEffect(() => {
    if (!show) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [show]);
  if (!show) return null;
  const text = typeof changes === "number" ? (changes === 1 ? tr("1 cambio sin guardar") : tr("{n} cambios sin guardar", { n: changes })) : tr("Cambios sin guardar");
  return (
    <div className="sticky bottom-24 z-30 mt-6 flex justify-center md:bottom-4" style={{ animation: "maya-fade-up 180ms ease-out" }}>
      <div role="status" className="flex w-full max-w-2xl items-center gap-2 rounded-full bg-(--maya-neutral-black) py-2 pl-5 pr-2 text-white shadow-(--shadow-floating)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="size-4 shrink-0 opacity-80" aria-hidden>
          <path d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
        </svg>
        <span className="min-w-0 flex-1 truncate text-table">{text}</span>
        <button type="button" onClick={onDiscard} disabled={saving} className="shrink-0 rounded-full px-3.5 py-2 text-table font-medium text-white/85 hover:bg-white/10 hover:text-white disabled:opacity-50">
          {tr("Descartar")}
        </button>
        <button type="button" onClick={onSave} disabled={saving} className="shrink-0 rounded-full bg-white px-4 py-2 text-table font-medium text-(--ink) hover:bg-white/90 disabled:opacity-60">
          {saving ? tr("Guardando…") : saveLabel ?? tr("Guardar cambios")}
        </button>
      </div>
    </div>
  );
}

/** Campo numérico sin flechas (cantidad, precio, %): a la derecha y con números tabulares. */
export const NUM_INPUT = "h-9 text-right tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none";

/**
 * Campo de un renglón de documento: en tarjeta angosta lleva su etiqueta arriba; en ancha (`@3xl`, con
 * `@container` en la tarjeta) la columna ya lo dice y la etiqueta queda solo para lectores de pantalla.
 */
export function LineField({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <label className={cn("block min-w-0", className)}>
      <span className="mb-1 block text-xs text-(--ink-muted) @3xl:sr-only">{label}</span>
      {children}
    </label>
  );
}

// ---------------------------------------------------------------------------
// MoneyInput — importe que se escribe en su lugar (lista de precios, tablas editables)
// ---------------------------------------------------------------------------
const MONEY_FMT = new Intl.NumberFormat("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Lo que la persona escribió → número; acepta «2,450.50» y «$2450». `null` si está vacío o no es número. */
export const parseMoney = (s: string): number | null => {
  const t = s.replace(/[$,\s]|US/gi, "");
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

/**
 * Campo de importe con la moneda antes y la unidad después («$ 2,450.00 / m²»). Muestra la cifra con formato y
 * al enfocarlo deja el número limpio para escribir. Guarda al salir del campo o con Enter (`onCommit` solo si
 * cambió); Escape regresa al valor guardado. `saved` muestra la palomita un momento después de guardar.
 */
export function MoneyInput({
  value,
  onCommit,
  currency = "MXN",
  unit,
  label,
  placeholder,
  disabled,
  saved,
  className,
}: {
  value: number | null;
  onCommit: (n: number | null) => void;
  currency?: string;
  /** Unidad corta: «m²», «pza». */
  unit?: string;
  /** Texto para lectores de pantalla (la columna ya lo dice a la vista). */
  label: string;
  placeholder?: string;
  disabled?: boolean;
  saved?: boolean;
  className?: string;
}) {
  const shown = value === null ? "" : MONEY_FMT.format(value);
  const [draft, setDraft] = useState(shown);
  const [editing, setEditing] = useState(false);
  // Si el valor cambia desde fuera (tiempo real, otra persona) y no se está escribiendo, se muestra el nuevo.
  useEffect(() => {
    if (!editing) setDraft(shown);
  }, [shown, editing]);
  const cancelled = useRef(false);
  const commit = () => {
    setEditing(false);
    if (cancelled.current) {
      cancelled.current = false;
      return setDraft(shown);
    }
    const n = parseMoney(draft);
    if (n === value) return setDraft(shown);
    onCommit(n);
  };
  // <label>: tocar cualquier parte del campo (también el espacio vacío) enfoca el número.
  return (
    <label
      className={cn(
        "inline-flex h-9 w-full min-w-0 cursor-text items-center justify-end gap-1 rounded-xl border border-(--maya-border-soft) bg-white px-2.5 text-table transition-all duration-200 focus-within:border-(--maya-neutral-black) focus-within:ring-2 focus-within:ring-(--maya-neutral-black)/10",
        disabled && "opacity-50",
        className,
      )}
    >
      <span aria-hidden className={cn("shrink-0 text-xs text-(--ink-muted)", !draft && !editing && "invisible")}>{currency === "MXN" ? "$" : currency === "USD" ? "US$" : currency}</span>
      <input
        aria-label={label}
        inputMode="decimal"
        value={draft}
        placeholder={placeholder}
        disabled={disabled}
        onFocus={(e) => {
          setEditing(true);
          setDraft(value === null ? "" : String(value));
          requestAnimationFrame(() => e.target.select());
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") {
            cancelled.current = true;
            (e.target as HTMLInputElement).blur();
          }
        }}
        className="min-w-[3ch] max-w-full flex-initial bg-transparent text-right font-medium tabular-nums text-(--ink) outline-none [field-sizing:content] placeholder:font-normal placeholder:text-(--ink-muted)"
      />
      {unit && <span aria-hidden className="shrink-0 text-xs text-(--ink-muted)">/ {unit}</span>}
      {saved && (
        <svg aria-hidden viewBox="0 0 24 24" className="size-3.5 shrink-0 text-ok" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="m5 12.5 4.5 4.5L19 7.5" />
        </svg>
      )}
    </label>
  );
}
