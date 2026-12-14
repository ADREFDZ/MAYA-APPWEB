"use client";

import { useMemo, useState } from "react";
import { cn } from "./cn";
import { SPRING } from "@/lib/motion";
import { useTr } from "@/lib/i18n/client";
import { UI } from "@/lib/i18n/phrases/ui";

export type FacetOption = { value: string; label: string; count: number; color?: string; leading?: React.ReactNode };

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const check = (
  <svg className="size-2.5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden>
    <path d="M5 10.5l3 3 7-7" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="16" style={{ animation: "maya-draw 200ms ease-out both" }} />
  </svg>
);

/**
 * Columna de filtro rápido: título, buscador (si hay muchas opciones) y opciones con casilla y conteo.
 * Varias opciones de la misma columna se suman («o»).
 */
export function FacetList({
  title,
  options,
  selected,
  onToggle,
  onClear,
  searchAfter = 7,
  maxHeight = 232,
  className,
}: {
  title: string;
  options: FacetOption[];
  selected: string[];
  onToggle: (value: string) => void;
  onClear?: () => void;
  searchAfter?: number;
  maxHeight?: number;
  className?: string;
}) {
  const tr = useTr(UI);
  const [q, setQ] = useState("");
  const shown = useMemo(() => (q ? options.filter((o) => norm(o.label).includes(norm(q))) : options), [options, q]);
  const active = selected.length;

  return (
    <div className={cn("flex min-w-0 flex-col rounded-2xl border bg-white transition-colors", active ? "border-(--maya-neutral-black)/25" : "border-(--border-card)", className)}>
      <div className="flex h-10 items-center gap-2 px-3">
        <p className="min-w-0 flex-1 truncate text-xs font-medium text-(--ink)">{title}</p>
        {active > 0 && onClear ? (
          <button
            type="button"
            onClick={onClear}
            className="rounded-full bg-(--maya-neutral-black) px-2 py-0.5 text-[10px] font-medium tabular-nums !text-white transition-opacity hover:opacity-80"
            style={{ animation: `maya-pop ${SPRING.bouncy.ms}ms ${SPRING.bouncy.ease}` }}
            title={tr("Quitar este filtro")}
          >
            {active} ✕
          </button>
        ) : (
          <span className="text-[10px] tabular-nums text-(--ink-muted)">{options.length}</span>
        )}
      </div>
      {options.length > searchAfter && (
        <div className="px-2 pb-1.5">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={tr("Buscar…")}
            aria-label={tr("Buscar en {title}", { title: title })}
            className="h-8 w-full rounded-lg bg-(--surface-canvas) px-2.5 text-xs text-(--ink) outline-none placeholder:text-(--ink-muted) focus:bg-white focus:ring-1 focus:ring-(--border-card)"
          />
        </div>
      )}
      <div className="overflow-y-auto overscroll-contain px-1.5 pb-1.5" style={{ maxHeight }}>
        {shown.length === 0 && <p className="px-2 py-3 text-center text-[11px] text-(--ink-muted)">{tr("Sin resultados")}</p>}
        {shown.map((o) => {
          const on = selected.includes(o.value);
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={on}
              onClick={() => onToggle(o.value)}
              className={cn(
                "group flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-xs transition-colors duration-150",
                on ? "bg-(--surface-subtle) text-(--ink)" : "text-(--ink) hover:bg-(--surface-canvas)",
              )}
            >
              <span
                className={cn(
                  "flex size-4 shrink-0 items-center justify-center rounded-[5px] border transition-colors duration-150",
                  on ? "border-(--maya-neutral-black) bg-(--maya-neutral-black) !text-white" : "border-(--maya-border-soft) bg-white group-hover:border-(--maya-neutral-black)/40",
                )}
              >
                {on && check}
              </span>
              {o.leading ?? (o.color ? <span className="size-2 shrink-0 rounded-full" style={{ background: o.color }} /> : null)}
              <span className={cn("min-w-0 flex-1 truncate", on && "font-medium")}>{o.label}</span>
              <span className="shrink-0 text-[11px] tabular-nums text-(--ink-muted)">{o.count}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Ficha de un filtro activo («Grupo: Calificado ✕»). */
export function FilterChip({ label, value, onRemove }: { label: string; value: string; onRemove: () => void }) {
  return (
    <span
      className="inline-flex h-7 max-w-full items-center gap-1 rounded-full border border-(--border-card) bg-white pl-3 pr-1 text-[11px] text-(--ink)"
      style={{ animation: `maya-pop ${SPRING.snappy.ms}ms ${SPRING.snappy.ease}` }}
    >
      <span className="shrink-0 text-(--ink-muted)">{label}:</span>
      <span className="min-w-0 truncate font-medium">{value}</span>
      <button type="button" onClick={onRemove} aria-label={`Quitar ${label}: ${value}`} className="ml-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-(--ink-muted) transition-colors hover:bg-(--surface-subtle) hover:text-(--ink)">
        <svg className="size-2.5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.6" aria-hidden>
          <path d="M6 6l8 8M14 6l-8 8" strokeLinecap="round" />
        </svg>
      </button>
    </span>
  );
}

/** Campo de texto, número o fecha con la misma forma de píldora que Combobox. */
export function PillInput({ className, ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={cn(
        "h-10 w-full min-w-0 rounded-full border border-(--border-card) bg-white px-4 text-xs text-(--ink) outline-none transition-shadow placeholder:text-(--ink-muted) hover:border-(--maya-neutral-black)/20 focus:border-(--maya-neutral-black)/30 focus:ring-2 focus:ring-(--maya-neutral-black)/10 disabled:opacity-40",
        className,
      )}
    />
  );
}
