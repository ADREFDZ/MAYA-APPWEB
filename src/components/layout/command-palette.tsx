"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/components/ui";
import { filterDestinations, type NavLink } from "@/config/nav-model";
import { t, type Locale } from "@/lib/i18n";
import { Icon } from "./icons";

type Dest = NavLink & { where: string };

/** Abre el buscador desde cualquier parte (botón de la barra, atajo de teclado). */
export const openSearch = () => window.dispatchEvent(new Event("maya:search"));

/**
 * Buscador (Ctrl K / ⌘K): por ahora busca pantallas; la búsqueda de clientes, pedidos, cotizaciones, placas y SIPL
 * se suma en la rama 2b. Teclado completo: ↑ ↓ para moverse, Enter para abrir, Esc para cerrar.
 */
export function CommandPalette({ destinations, locale }: { destinations: Dest[]; locale: Locale }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const results = useMemo(() => filterDestinations(destinations, q, 14), [destinations, q]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("maya:search", onOpen);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("maya:search", onOpen); };
  }, []);
  useEffect(() => {
    if (open) { setQ(""); setI(0); requestAnimationFrame(() => input.current?.focus()); }
  }, [open]);
  useEffect(() => setI(0), [q]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${i}"]`)?.scrollIntoView({ block: "nearest" });
  }, [i]);

  if (!open) return null;
  const go = (d?: Dest) => {
    if (!d) return;
    setOpen(false);
    router.push(d.href);
  };
  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-start justify-center px-3 pt-[12vh]" role="dialog" aria-modal="true" aria-label={t(locale, "search")}>
      <div className="absolute inset-0 bg-(--maya-neutral-black)/20 backdrop-blur-[2px]" onClick={() => setOpen(false)} style={{ animation: "maya-fade-up 140ms ease-out" }} />
      <div className="relative w-full max-w-xl overflow-hidden rounded-[20px] bg-white shadow-(--shadow-floating)" style={{ animation: "maya-rise 180ms ease-out" }}>
        <div className="flex items-center gap-3 border-b border-(--border-card) px-4">
          <Icon name="search" className="size-[18px] shrink-0 text-(--ink-muted)" />
          <input
            ref={input}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setOpen(false);
              else if (e.key === "ArrowDown") { e.preventDefault(); setI((x) => Math.min(x + 1, results.length - 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setI((x) => Math.max(x - 1, 0)); }
              else if (e.key === "Enter") { e.preventDefault(); go(results[i]); }
            }}
            placeholder={t(locale, "searchPlaceholder")}
            aria-label={t(locale, "search")}
            className="h-14 min-w-0 flex-1 bg-transparent text-base text-(--ink) outline-none placeholder:text-(--ink-muted) focus-visible:outline-0"
          />
          <kbd className="rounded-md bg-(--surface-subtle) px-1.5 py-0.5 text-xs text-(--ink-muted)">Esc</kbd>
        </div>
        <ul ref={list} role="listbox" className="max-h-[52vh] overflow-y-auto p-2">
          {results.length === 0 ? (
            <li className="px-3 py-8 text-center text-sm text-(--ink-muted)">{t(locale, "noResults")}</li>
          ) : (
            <>
              <li className="px-3 pb-1 pt-1 text-xs text-(--ink-muted)">{t(locale, "searchScreens")}</li>
              {results.map((d, n) => (
                <li key={d.href} data-i={n} role="option" aria-selected={n === i}>
                  <button
                    type="button"
                    onMouseMove={() => setI(n)}
                    onClick={() => go(d)}
                    className={cn("flex w-full items-center gap-3 rounded-[12px] px-3 py-2.5 text-left", n === i ? "bg-(--surface-subtle)" : "")}
                  >
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-(--surface-canvas) text-(--ink-muted)">
                      <Icon name={d.icon ?? "lists"} className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-(--ink)">{d.label}</span>
                      {d.where && <span className="block truncate text-xs text-(--ink-muted)">{d.where}</span>}
                    </span>
                    {n === i && <Icon name="chevron" className="size-3.5 shrink-0 -rotate-90 text-(--ink-muted)" />}
                  </button>
                </li>
              ))}
            </>
          )}
        </ul>
        <p className="border-t border-(--border-card) px-4 py-2.5 text-xs text-(--ink-muted)">{t(locale, "searchKeys")}</p>
      </div>
    </div>,
    document.body,
  );
}
