"use client";

import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "./cn";
import { buttonClasses } from "./button";
import { Icon } from "@/components/layout/icons";
import { SPRING, prefersReducedMotion, usePresence } from "@/lib/motion";

export type Anchor = { x: number; y: number; w: number; h: number };
const MenuClose = createContext<() => void>(() => {});
/** Orden de apertura de las capas flotantes: una capa abierta encima (más nueva) no cuenta como «afuera». */
let floatingSeq = 0;
const ITEM = '[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"],[role="option"]';

/**
 * Superficie flotante: se dibuja sobre la página (no la recortan las tablas con scroll), crece desde
 * su ancla con resorte, se voltea hacia arriba si no cabe, el resaltado se desliza entre opciones y
 * las opciones entran escalonadas. Flechas, Inicio/Fin, Enter y Esc.
 */
export function Floating({
  open,
  anchor,
  align = "left",
  onClose,
  className,
  children,
  label,
  returnFocus,
}: {
  open: boolean;
  anchor: Anchor | null;
  align?: "left" | "right";
  onClose: () => void;
  className?: string;
  children: React.ReactNode;
  label?: string;
  returnFocus?: HTMLElement | null;
}) {
  const { mounted, visible } = usePresence(open, 140);
  const panel = useRef<HTMLDivElement>(null);
  const [seq, setSeq] = useState(0);
  const seqRef = useRef(0);
  useEffect(() => {
    if (!open) return;
    seqRef.current = ++floatingSeq;
    setSeq(seqRef.current);
  }, [open]);
  const [pos, setPos] = useState<{ top: number; left: number; up: boolean } | null>(null);
  const [hl, setHl] = useState<{ top: number; height: number } | null>(null);

  // Posición (y volteo si no cabe abajo)
  useLayoutEffect(() => {
    if (!mounted || !anchor || !panel.current) return;
    const place = () => {
      const p = panel.current!;
      const pw = p.offsetWidth;
      const ph = p.offsetHeight;
      const below = window.innerHeight - (anchor.y + anchor.h);
      const up = below < ph + 12 && anchor.y > ph + 12;
      const top = up ? anchor.y - ph - 6 : anchor.y + anchor.h + 6;
      let left = align === "right" ? anchor.x + anchor.w - pw : anchor.x;
      left = Math.max(8, Math.min(left, window.innerWidth - pw - 8));
      setPos({ top: Math.max(8, top), left, up });
    };
    place();
    // Si el contenido cambia de tamaño (p. ej. al filtrar una lista larga), se vuelve a acomodar junto a su botón.
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(place) : null;
    ro?.observe(panel.current);
    return () => ro?.disconnect();
  }, [mounted, anchor, align]);

  // Al abrir, el foco pasa al menú (o a su buscador) para que las flechas no desplacen la página.
  useEffect(() => {
    if (!mounted) return;
    const f = requestAnimationFrame(() => {
      const p = panel.current;
      if (!p || p.contains(document.activeElement)) return;
      (p.querySelector<HTMLElement>("[data-autofocus]") ?? p).focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(f);
  }, [mounted]);

  // Entrada escalonada de opciones
  useEffect(() => {
    if (!visible || !panel.current || prefersReducedMotion()) return;
    panel.current.querySelectorAll<HTMLElement>(ITEM).forEach((el, i) => {
      if (i > 10) return;
      el.animate([{ opacity: 0, transform: "translateY(-3px)" }, { opacity: 1, transform: "none" }], { duration: 180, delay: 20 + i * 18, easing: "ease-out", fill: "backwards" });
    });
  }, [visible]);

  // Cerrar con clic afuera, al desplazar o redimensionar
  useEffect(() => {
    if (!open) return;
    // Un menú abierto ENCIMA de este (p. ej. una lista dentro de un filtro) no cuenta como «afuera».
    const inLayer = (t: EventTarget | null) => {
      const layer = t instanceof Element ? t.closest("[data-floating]") : null;
      return Boolean(layer) && Number(layer!.getAttribute("data-floating")) > seqRef.current;
    };
    const onDown = (e: PointerEvent) => {
      if (inLayer(e.target)) return;
      if (!panel.current?.contains(e.target as Node) && !returnFocus?.contains(e.target as Node)) onClose();
    };
    const onScroll = (e: Event) => !panel.current?.contains(e.target as Node) && !inLayer(e.target) && onClose();
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onClose);
    };
  }, [open, onClose, returnFocus]);

  function close() {
    onClose();
    returnFocus?.focus?.({ preventScroll: true });
  }

  function highlight(el: HTMLElement | null) {
    if (!el || !panel.current || el.getAttribute("aria-disabled") === "true" || (el as HTMLButtonElement).disabled) return setHl(null);
    setHl({ top: el.offsetTop, height: el.offsetHeight });
  }

  function onKeyDown(e: React.KeyboardEvent) {
    const items = Array.from(panel.current?.querySelectorAll<HTMLElement>(ITEM) ?? []).filter((el) => !(el as HTMLButtonElement).disabled);
    if (e.key === "Escape") {
      e.preventDefault();
      return close();
    }
    if (!items.length || !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : e.key === "ArrowDown" ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
    items[next].focus();
    highlight(items[next]);
  }

  if (!mounted || typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={panel}
      data-floating={seq}
      role="menu"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onPointerMove={(e) => highlight((e.target as HTMLElement).closest(ITEM) as HTMLElement | null)}
      onPointerLeave={() => setHl(null)}
      onFocus={(e) => (e.target as HTMLElement).matches(ITEM) && highlight(e.target as HTMLElement)}
      onClick={(e) => e.stopPropagation()}
      style={{
        top: pos?.top ?? -9999,
        left: pos?.left ?? -9999,
        opacity: visible && pos ? 1 : 0,
        transform: visible && pos ? "scale(1)" : "scale(0.96)",
        transformOrigin: `${align === "right" ? "right" : "left"} ${pos?.up ? "bottom" : "top"}`,
        transition: visible ? `opacity 120ms ease, transform ${SPRING.morph.ms}ms ${SPRING.morph.ease}` : "opacity 110ms ease, transform 120ms ease-in",
      }}
      className={cn(
        "fixed z-[90] max-h-[70vh] min-w-48 overflow-y-auto rounded-xl border border-(--border-card) bg-white/95 p-1.5 text-left normal-case tracking-normal shadow-(--shadow-floating) backdrop-blur-md outline-none",
        className,
      )}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-1.5 rounded-lg bg-(--surface-subtle)"
        style={{
          top: hl?.top ?? 0,
          height: hl?.height ?? 0,
          opacity: hl ? 1 : 0,
          transition: hl ? `top ${SPRING.snappy.ms}ms ${SPRING.snappy.ease}, height ${SPRING.snappy.ms}ms ${SPRING.snappy.ease}, opacity 120ms ease` : "opacity 120ms ease",
        }}
      />
      <div className="relative">
        <MenuClose.Provider value={close}>{children}</MenuClose.Provider>
      </div>
    </div>,
    document.body,
  );
}

/** Botón que abre una superficie flotante. `children(close)` dibuja el contenido. */
export function Popover({
  trigger,
  children,
  align = "left",
  className,
  label,
}: {
  trigger: (open: boolean) => React.ReactNode;
  children: (close: () => void) => React.ReactNode;
  align?: "left" | "right";
  className?: string;
  label: string;
}) {
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const open = anchor !== null;
  const close = () => setAnchor(null);

  function toggle(e: React.SyntheticEvent) {
    e.stopPropagation();
    if (open) return close();
    const r = btn.current!.getBoundingClientRect();
    setAnchor({ x: r.left, y: r.top, w: r.width, h: r.height });
  }

  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
        onKeyDown={(e) => e.key === "ArrowDown" && !open && toggle(e)}
        className="inline-flex max-w-full rounded-full outline-none focus-visible:ring-2 focus-visible:ring-(--maya-neutral-black)/15"
      >
        {trigger(open)}
      </button>
      <Floating open={open} anchor={anchor} align={align} onClose={close} className={className} label={label} returnFocus={btn.current}>
        {children(close)}
      </Floating>
    </>
  );
}

/**
 * Botón «⋯» con las acciones secundarias de un documento (cerrar, cancelar, ver el deal…). La acción principal va
 * aparte, como botón negro; aquí solo lo que se usa de vez en cuando.
 */
/** `quiet`: sin borde, para el «…» de cada renglón de una tabla. */
export function MoreMenu({ label, children, align = "right", quiet }: { label: string; children: (close: () => void) => React.ReactNode; align?: "left" | "right"; quiet?: boolean }) {
  return (
    <Popover
      label={label}
      align={align}
      className="min-w-56"
      trigger={(open) => (
        <span aria-hidden className={cn(buttonClasses({ variant: quiet ? "ghost" : "secondary", size: "icon" }), quiet && "size-8 text-(--ink-muted)", open && "bg-(--surface-subtle)")}>
          <Icon name="dots" className="size-5" />
        </span>
      )}
    >
      {children}
    </Popover>
  );
}

/** Menú con clic derecho (o mantener presionado en celular) sobre cualquier elemento. */
export function ContextMenu({ children, menu, label = "Opciones", disabled }: { children: React.ReactNode; menu: (close: () => void) => React.ReactNode; label?: string; disabled?: boolean }) {
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const close = () => setAnchor(null);
  const openAt = (x: number, y: number) => setAnchor({ x, y, w: 0, h: 0 });
  return (
    <>
      <div
        className="contents"
        onContextMenu={(e) => {
          if (disabled || (e.target as HTMLElement).closest("input,textarea,select")) return;
          e.preventDefault();
          openAt(e.clientX, e.clientY);
        }}
        onTouchStart={(e) => {
          if (disabled) return;
          const t = e.touches[0];
          timer.current = window.setTimeout(() => openAt(t.clientX, t.clientY), 550);
        }}
        onTouchEnd={() => window.clearTimeout(timer.current)}
        onTouchMove={() => window.clearTimeout(timer.current)}
      >
        {children}
      </div>
      <Floating open={anchor !== null} anchor={anchor} onClose={close} label={label}>
        {menu(close)}
      </Floating>
    </>
  );
}

/** Opción de menú. Cierra el menú al elegirla (salvo `keepOpen`). */
export function MenuItem({
  children,
  onClick,
  tone = "default",
  disabled,
  icon,
  hint,
  keepOpen,
}: {
  children: React.ReactNode;
  onClick: () => void;
  tone?: "default" | "danger";
  disabled?: boolean;
  icon?: React.ReactNode;
  /** Texto a la derecha (atajo, conteo). */
  hint?: React.ReactNode;
  keepOpen?: boolean;
}) {
  const close = useContext(MenuClose);
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={() => {
        onClick();
        if (!keepOpen) close();
      }}
      className={cn(
        "relative flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium outline-none transition-colors disabled:opacity-40",
        tone === "danger" ? "text-danger" : "text-(--ink)",
      )}
    >
      {icon && <span className="flex size-4 shrink-0 items-center justify-center text-(--ink-muted)">{icon}</span>}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {hint && <span className="shrink-0 text-xs text-(--ink-muted)">{hint}</span>}
    </button>
  );
}

export function MenuLabel({ children }: { children: React.ReactNode }) {
  return <p className="px-2.5 pb-1 pt-1.5 text-xs font-medium text-(--ink-muted)">{children}</p>;
}

export function MenuSeparator() {
  return <div className="my-1 h-px bg-(--border-card)" role="separator" />;
}
