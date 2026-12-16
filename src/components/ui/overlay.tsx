"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { cn } from "./cn";
import { SPRING, prefersReducedMotion, useEscape, useFocusTrap, usePresence, useScrollLock, useStableId } from "@/lib/motion";
import { useTr } from "@/lib/i18n/client";
import { UI } from "@/lib/i18n/phrases/ui";

/**
 * true solo en el navegador y después de la hidratación. Evita el error de hidratación cuando un
 * diálogo o panel ya viene abierto desde el servidor (p. ej. /crm/deals?deal=… desde un aviso).
 */
const noop = () => () => {};
function useHydrated() {
  return useSyncExternalStore(noop, () => true, () => false);
}

const closeIcon = (
  <svg className="size-4" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
    <path d="M6 6l8 8M14 6l-8 8" strokeLinecap="round" />
  </svg>
);

/**
 * Diálogo modal: fondo que se desenfoca, panel que sube 8 px y crece desde 0.96 con resorte.
 * Esc o clic afuera cierran; el foco queda atrapado dentro y regresa al botón que lo abrió.
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
  dismissible = true,
  bare = false,
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  children?: React.ReactNode;
  footer?: React.ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
  /** false: no se cierra con clic afuera (formularios largos). */
  dismissible?: boolean;
  /** Sin encabezado (confirmaciones): el título va dentro del contenido; se usa como etiqueta accesible. */
  bare?: boolean;
}) {
  const tr = useTr(UI);
  const { mounted, visible } = usePresence(open, 180);
  const hydrated = useHydrated();
  const trap = useFocusTrap(open);
  useEscape(open, onClose);
  const titleId = useStableId("dlg");
  useScrollLock(open);
  if (!mounted || !hydrated) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center p-4 sm:items-center"
      onPointerDown={(e) => dismissible && e.target === e.currentTarget && onClose()}
      style={{
        backgroundColor: visible ? "color-mix(in srgb, var(--maya-neutral-black) 28%, transparent)" : "transparent",
        backdropFilter: visible ? "blur(6px)" : "blur(0px)",
        transition: "background-color 200ms ease, backdrop-filter 200ms ease",
      }}
    >
      <div
        ref={trap}
        role="dialog"
        aria-modal="true"
        aria-labelledby={bare ? undefined : titleId}
        aria-label={bare && typeof title === "string" ? title : undefined}
        className={cn(
          "flex max-h-[calc(100dvh-2rem)] w-full flex-col overflow-hidden rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-floating)",
          size === "sm" ? "max-w-sm" : size === "lg" ? "max-w-2xl" : size === "xl" ? "max-w-4xl" : "max-w-md",
        )}
        style={{
          opacity: visible ? 1 : 0,
          transform: visible ? "translateY(0) scale(1)" : "translateY(8px) scale(0.96)",
          transition: visible
            ? `opacity 160ms ease, transform ${SPRING.smooth.ms}ms ${SPRING.smooth.ease}`
            : "opacity 140ms ease, transform 160ms ease-in",
        }}
      >
        {!bare && <header className="flex items-start justify-between gap-4 px-6 pb-2 pt-6">
          <div className="min-w-0">
            <h2 id={titleId} className="text-base font-medium text-(--ink)">
              {title}
            </h2>
            {description && <p className="mt-1 text-sm text-(--ink-muted)">{description}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label={tr("Cerrar")} className="-mr-2 -mt-1 flex size-8 shrink-0 items-center justify-center rounded-full text-(--ink-muted) transition-colors hover:bg-(--surface-subtle) hover:text-(--ink)">
            {closeIcon}
          </button>
        </header>}
        {children && <div className={cn("min-h-0 flex-1 overflow-y-auto px-6", bare ? "py-6" : "py-3")}>{children}</div>}
        {footer && <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-(--border-card) px-6 py-4">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

type Side = "right" | "left" | "bottom";

/**
 * Panel lateral (o inferior en celular). Entra con resorte desde su borde; se cierra arrastrando
 * la cabecera más de un tercio o con un gesto rápido; si no, regresa con rebote.
 */
export function Drawer({
  open,
  onClose,
  side = "right",
  title,
  header,
  children,
  footer,
  width = "max-w-xl",
  label,
  flush,
}: {
  open: boolean;
  onClose: () => void;
  side?: Side;
  /** Sin margen interior: el contenido pone el suyo (tablas a todo lo ancho, cabeceras propias). */
  flush?: boolean;
  title?: React.ReactNode;
  /** Cabecera propia (reemplaza al título). También es la zona para arrastrar. */
  header?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  width?: string;
  label?: string;
}) {
  const tr = useTr(UI);
  const { mounted, visible } = usePresence(open, 220);
  const hydrated = useHydrated();
  const trap = useFocusTrap(open);
  useEscape(open, onClose);
  const [drag, setDrag] = useState(0);
  const start = useRef<{ pos: number; t: number } | null>(null);
  useScrollLock(open);
  if (!mounted || !hydrated) return null;

  const axis = side === "bottom" ? "Y" : "X";
  const dir = side === "left" ? -1 : 1;
  const hidden = side === "bottom" ? "translateY(100%)" : `translateX(${dir * 100}%)`;
  const dragging = start.current !== null;

  function onPointerDown(e: React.PointerEvent) {
    if ((e.target as HTMLElement).closest("button,a,input,select,textarea")) return;
    if (prefersReducedMotion()) return;
    start.current = { pos: axis === "X" ? e.clientX : e.clientY, t: performance.now() };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function onPointerMove(e: React.PointerEvent) {
    if (!start.current) return;
    const delta = ((axis === "X" ? e.clientX : e.clientY) - start.current.pos) * dir;
    setDrag(delta > 0 ? delta : delta / 6); // hacia adentro, con resistencia
  }
  function onPointerUp(e: React.PointerEvent) {
    if (!start.current) return;
    const el = (e.currentTarget as HTMLElement).closest("[role=dialog]") as HTMLElement | null;
    const size = el ? (axis === "X" ? el.offsetWidth : el.offsetHeight) : 400;
    const velocity = drag / Math.max(1, performance.now() - start.current.t);
    start.current = null;
    if (drag > size / 3 || velocity > 0.6) onClose();
    setDrag(0);
  }

  const panelPos = side === "right" ? "right-0 top-0 h-full w-full" : side === "left" ? "left-0 top-0 h-full w-full" : "bottom-0 left-0 max-h-[88dvh] w-full rounded-t-(--radius-card)";

  return createPortal(
    <div className="fixed inset-0 z-[75]">
      <div
        className="absolute inset-0"
        onPointerDown={onClose}
        style={{
          backgroundColor: "color-mix(in srgb, var(--maya-neutral-black) 20%, transparent)",
          backdropFilter: "blur(2px)",
          opacity: visible ? 1 : 0,
          transition: "opacity 220ms ease",
        }}
      />
      <div
        ref={trap}
        role="dialog"
        aria-modal="true"
        aria-label={label ?? (typeof title === "string" ? title : undefined)}
        className={cn("absolute flex flex-col bg-white shadow-(--shadow-floating)", panelPos, side !== "bottom" && width)}
        style={{
          transform: visible ? (drag ? `translate${axis}(${dir * drag}px)` : "none") : hidden,
          transition: dragging ? "none" : visible ? `transform ${SPRING.smooth.ms}ms ${SPRING.smooth.ease}` : "transform 200ms cubic-bezier(0.4, 0, 1, 1)",
        }}
      >
        <div onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} className="shrink-0 touch-none select-none">
          {side === "bottom" && <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-(--surface-subtle)" aria-hidden />}
          {header ?? (
            <div className="flex items-center justify-between gap-3 border-b border-(--border-card) px-6 py-4">
              <h2 className="truncate text-base font-medium text-(--ink)">{title}</h2>
              <button type="button" onClick={onClose} aria-label={tr("Cerrar")} className="flex size-8 items-center justify-center rounded-full text-(--ink-muted) hover:bg-(--surface-subtle) hover:text-(--ink)">
                {closeIcon}
              </button>
            </div>
          )}
        </div>
        <div className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain", !flush && "px-6 py-5")}>{children}</div>
        {footer && <div className="shrink-0 border-t border-(--border-card) px-6 py-4">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
