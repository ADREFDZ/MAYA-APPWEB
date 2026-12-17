"use client";

import { useMemo, useRef, useState } from "react";
import { cn } from "./cn";
import { Floating, type Anchor } from "./menu";
import { SPRING, useAutoHeight } from "@/lib/motion";
import { useTr } from "@/lib/i18n/client";
import { UI } from "@/lib/i18n/phrases/ui";

export type SelectOption = { value: string; label: string; hint?: string; keywords?: string };

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

function useAnchor() {
  const btn = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const open = () => {
    const r = btn.current!.getBoundingClientRect();
    setAnchor({ x: r.left, y: r.top, w: r.width, h: r.height });
  };
  return { btn, anchor, open, close: () => setAnchor(null) };
}

const triggerClass =
  "flex h-10 w-full items-center gap-2 rounded-full border border-(--border-card) bg-white px-4 text-left text-xs font-medium text-(--ink) outline-none transition-shadow hover:border-(--maya-neutral-black)/20 focus-visible:ring-2 focus-visible:ring-(--maya-neutral-black)/10";
const chevron = (open: boolean) => (
  <svg
    className="ml-auto size-3.5 shrink-0 text-(--ink-muted)"
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    aria-hidden
    style={{ transform: open ? "rotate(180deg)" : "none", transition: `transform ${SPRING.snappy.ms}ms ${SPRING.snappy.ease}` }}
  >
    <path d="M5 8l5 5 5-5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

function OptionList({
  options,
  query,
  setQuery,
  isSelected,
  onPick,
  multiple,
  searchable,
  emptyText,
}: {
  options: SelectOption[];
  query: string;
  setQuery: (q: string) => void;
  isSelected: (v: string) => boolean;
  onPick: (v: string) => void;
  multiple?: boolean;
  searchable: boolean;
  emptyText: string;
}) {
  const tr = useTr(UI);
  const box = useAutoHeight<HTMLDivElement>("smooth");
  const filtered = useMemo(() => {
    const q = norm(query.trim());
    return q ? options.filter((o) => norm(`${o.label} ${o.keywords ?? ""} ${o.hint ?? ""}`).includes(q)) : options;
  }, [options, query]);
  return (
    <div className="w-full">
      {searchable && (
        <input
          data-autofocus
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              (e.currentTarget.parentElement?.querySelector('[role="option"]') as HTMLElement | null)?.focus();
            }
            if (e.key === "Enter" && filtered[0]) {
              e.preventDefault();
              onPick(filtered[0].value);
            }
          }}
          placeholder={tr("Buscar…")}
          aria-label={tr("Buscar opción")}
          className="mb-1 h-8 w-full rounded-lg border border-(--border-card) bg-white px-2.5 text-xs text-(--ink) outline-none focus:border-(--maya-neutral-black)/30"
        />
      )}
      <div ref={box} role="listbox" aria-multiselectable={multiple || undefined} className="max-h-[min(300px,40vh)] overflow-y-auto">
        {filtered.length === 0 && <p className="px-2.5 py-3 text-center text-xs text-(--ink-muted)">{emptyText}</p>}
        {filtered.map((o) => {
          const sel = isSelected(o.value);
          return (
            <button
              key={o.value}
              type="button"
              role="option"
              aria-selected={sel}
              onClick={() => onPick(o.value)}
              className="relative flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-(--ink) outline-none"
            >
              <span
                className={cn(
                  "flex size-4 shrink-0 items-center justify-center border transition-colors",
                  multiple ? "rounded" : "rounded-full",
                  sel ? "border-(--maya-neutral-black) bg-(--maya-neutral-black) !text-white" : "border-(--maya-border-soft) bg-white",
                )}
              >
                {sel && (
                  <svg className="size-2.5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden>
                    <path d="M5 10.5l3 3 7-7" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="16" style={{ animation: "maya-draw 200ms ease-out both" }} />
                  </svg>
                )}
              </span>
              <span className="min-w-0 flex-1 truncate">{o.label}</span>
              {o.hint && <span className="shrink-0 text-xs text-(--ink-muted)">{o.hint}</span>}
            </button>
          );
        })}
      </div>
      <style>{`@keyframes maya-draw{from{stroke-dashoffset:16}to{stroke-dashoffset:0}}`}</style>
    </div>
  );
}

/** Lista desplegable de una opción con búsqueda (se activa sola con más de 7 opciones). */
export function Combobox({
  value,
  onChange,
  options,
  placeholder,
  label,
  allowClear,
  searchable,
  className,
  emptyText,
  onQueryChange,
}: {
  value: string | null;
  onChange: (v: string | null) => void;
  options: SelectOption[];
  placeholder?: string;
  label: string;
  allowClear?: boolean;
  searchable?: boolean;
  className?: string;
  emptyText?: string;
  /** Búsqueda en el servidor: avisa lo que se escribe para traer opciones nuevas (p. ej. cuentas). */
  onQueryChange?: (q: string) => void;
}) {
  const tr = useTr(UI);
  const { btn, anchor, open, close } = useAnchor();
  const [query, setQueryState] = useState("");
  const setQuery = (q: string) => {
    setQueryState(q);
    onQueryChange?.(q);
  };
  const current = options.find((o) => o.value === value);
  return (
    <div className={cn("relative", className)}>
      <button ref={btn} type="button" aria-haspopup="listbox" aria-expanded={!!anchor} aria-label={label} onClick={() => (anchor ? close() : open())} className={triggerClass}>
        <span key={current?.value ?? "none"} className={cn("truncate", !current && "text-(--ink-muted)")} style={{ animation: "maya-rise 180ms ease-out" }}>
          {current?.label ?? placeholder ?? tr("Elige…")}
        </span>
        {chevron(!!anchor)}
      </button>
      {allowClear && current && (
        <button
          type="button"
          aria-label={tr("Quitar selección")}
          onClick={() => onChange(null)}
          className="absolute right-8 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded-full text-(--ink-muted) hover:bg-(--surface-subtle) hover:text-(--ink)"
        >
          ✕
        </button>
      )}
      <Floating
        open={!!anchor}
        anchor={anchor}
        onClose={() => {
          close();
          setQuery("");
        }}
        label={label}
        returnFocus={btn.current}
      >
        <div style={{ minWidth: anchor?.w ?? 200, maxWidth: Math.max(anchor?.w ?? 200, 360) }}>
          <OptionList
            options={options}
            query={query}
            setQuery={setQuery}
            isSelected={(v) => v === value}
            searchable={searchable ?? options.length > 7}
            emptyText={emptyText ?? tr("Sin resultados")}
            onPick={(v) => {
              onChange(v);
              close();
              setQuery("");
              btn.current?.focus();
            }}
          />
        </div>
      </Floating>
      <style>{`@keyframes maya-rise{from{opacity:0;transform:translateY(4px);filter:blur(2px)}to{opacity:1;transform:none;filter:none}}`}</style>
    </div>
  );
}

/** Selección múltiple con chips y «+N». */
export function MultiSelect({
  values,
  onChange,
  options,
  placeholder,
  label,
  maxVisible = 2,
  className,
}: {
  values: string[];
  onChange: (v: string[]) => void;
  options: SelectOption[];
  placeholder?: string;
  label: string;
  maxVisible?: number;
  className?: string;
}) {
  const tr = useTr(UI);
  const { btn, anchor, open, close } = useAnchor();
  const [query, setQuery] = useState("");
  const selected = options.filter((o) => values.includes(o.value));
  const shown = selected.slice(0, maxVisible);
  const rest = selected.length - shown.length;
  return (
    <div className={cn("relative", className)}>
      <button ref={btn} type="button" aria-haspopup="listbox" aria-expanded={!!anchor} aria-label={label} onClick={() => (anchor ? close() : open())} className={triggerClass}>
        {selected.length === 0 && <span className="truncate text-(--ink-muted)">{placeholder}</span>}
        {shown.map((o) => (
          <span key={o.value} className="max-w-28 truncate rounded-full bg-(--surface-subtle) px-2 py-0.5 text-xs" style={{ animation: `maya-chip ${SPRING.snappy.ms}ms ${SPRING.snappy.ease}` }}>
            {o.label}
          </span>
        ))}
        {rest > 0 && (
          <span key={rest} className="text-xs tabular-nums text-(--ink-muted)" style={{ animation: "maya-chip 200ms ease-out" }}>
            +{rest}
          </span>
        )}
        {chevron(!!anchor)}
      </button>
      <Floating
        open={!!anchor}
        anchor={anchor}
        onClose={() => {
          close();
          setQuery("");
        }}
        label={label}
        returnFocus={btn.current}
      >
        <div style={{ minWidth: anchor?.w ?? 200, maxWidth: Math.max(anchor?.w ?? 200, 360) }}>
          <OptionList
            options={options}
            query={query}
            setQuery={setQuery}
            multiple
            isSelected={(v) => values.includes(v)}
            searchable={options.length > 7}
            emptyText={tr("Sin resultados")}
            onPick={(v) => onChange(values.includes(v) ? values.filter((x) => x !== v) : [...values, v])}
          />
          {values.length > 0 && (
            <button type="button" onClick={() => onChange([])} className="mt-1 w-full rounded-lg px-2.5 py-1.5 text-left text-xs text-(--ink-muted) hover:text-(--ink)">
              {tr("Quitar todo")}
            </button>
          )}
        </div>
      </Floating>
      <style>{`@keyframes maya-chip{from{opacity:0;transform:scale(0.9);filter:blur(2px)}to{opacity:1;transform:none;filter:none}}`}</style>
    </div>
  );
}
