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
}: {
  children: React.ReactNode;
  onConfirm: () => void;
  duration?: number;
  tone?: "danger" | "default";
  doneLabel?: React.ReactNode;
  className?: string;
  disabled?: boolean;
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
      aria-label={typeof children === "string" ? tr("{children} (mantén presionado)", { children: children }) : undefined}
      title={tr("Mantén presionado para confirmar")}
      className={cn(
        "relative inline-flex h-8 select-none items-center justify-center overflow-hidden rounded-full border px-4 text-xs font-medium transition-transform active:scale-[0.97] disabled:opacity-40",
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
        {done ? doneLabel : holding ? "Sigue presionando…" : children}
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
            className="pointer-events-none fixed z-[95] max-w-64 rounded-lg bg-(--maya-neutral-black) px-2.5 py-1.5 text-[11px] leading-snug !text-white shadow-(--shadow-floating)"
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
