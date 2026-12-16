"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { cn } from "./cn";
import { SPRING } from "@/lib/motion";

export type SegmentOption<T extends string> = { value: T; label: React.ReactNode; count?: number; disabled?: boolean };

/**
 * Pestañas / control segmentado con una sola píldora que se desliza a la opción elegida (resorte).
 * Flechas izquierda/derecha, Inicio y Fin. `variant`: "soft" (píldora blanca) o "solid" (píldora negra).
 */
export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  label,
  variant = "soft",
  size = "md",
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  options: SegmentOption<T>[];
  label: string;
  variant?: "soft" | "solid" | "underline";
  size?: "sm" | "md";
  className?: string;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);
  const [animate, setAnimate] = useState(false);

  useLayoutEffect(() => {
    const measure = () => {
      const el = wrap.current?.querySelector<HTMLElement>(`[data-value="${CSS.escape(value)}"]`);
      if (el) setPill({ left: el.offsetLeft, width: el.offsetWidth });
    };
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    if (wrap.current) ro?.observe(wrap.current);
    return () => ro?.disconnect();
  }, [value, options.length]);

  function onKeyDown(e: React.KeyboardEvent) {
    const enabled = options.filter((o) => !o.disabled);
    const i = enabled.findIndex((o) => o.value === value);
    const next =
      e.key === "ArrowRight" ? enabled[(i + 1) % enabled.length] : e.key === "ArrowLeft" ? enabled[(i - 1 + enabled.length) % enabled.length] : e.key === "Home" ? enabled[0] : e.key === "End" ? enabled[enabled.length - 1] : null;
    if (!next) return;
    e.preventDefault();
    setAnimate(true);
    onChange(next.value);
    wrap.current?.querySelector<HTMLElement>(`[data-value="${CSS.escape(next.value)}"]`)?.focus();
  }

  const solid = variant === "solid";
  const line = variant === "underline";
  return (
    <div
      ref={wrap}
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn("maya-scroll-none relative inline-flex max-w-full overflow-x-auto", line ? "gap-1" : "rounded-full p-1", solid || line ? "" : "bg-(--surface-subtle)", className)}
    >
      <span
        aria-hidden
        className={cn("pointer-events-none absolute", line ? "bottom-0 h-[2px] rounded-full bg-(--maya-neutral-black)" : "bottom-1 top-1 rounded-full", !line && (solid ? "bg-(--maya-neutral-black)" : "bg-white shadow-sm"))}
        style={{
          left: pill?.left ?? 0,
          width: pill?.width ?? 0,
          opacity: pill ? 1 : 0,
          transition: animate ? `left ${SPRING.morph.ms}ms ${SPRING.morph.ease}, width ${SPRING.morph.ms}ms ${SPRING.morph.ease}` : "none",
        }}
      />
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            data-value={o.value}
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            disabled={o.disabled}
            onClick={() => {
              setAnimate(true);
              onChange(o.value);
            }}
            className={cn(
              "relative z-[1] shrink-0 whitespace-nowrap font-medium transition-colors duration-200 disabled:opacity-40",
              line ? "rounded-lg px-3 pb-2.5 pt-1.5 text-table hover:bg-(--surface-canvas)" : cn("rounded-full", size === "sm" ? "px-3 py-1 text-xs" : "px-4 py-1.5 text-xs"),
              active ? (solid ? "!text-white" : "text-(--ink)") : "text-(--ink-muted) hover:text-(--ink)",
            )}
          >
            {o.label}
            {o.count ? <span className={cn("ml-1.5 tabular-nums", active ? "opacity-70" : "opacity-60")}>{o.count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
