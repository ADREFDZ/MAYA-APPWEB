"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Badge, cn } from "@/components/ui";
import { filterDestinations, type NavLink } from "@/config/nav-model";
import { t, type Locale } from "@/lib/i18n";
import { searchEverything } from "@/lib/search/actions";
import { fold, highlight, type SearchGroup, type SearchHit, type SearchKind, type SearchTone } from "@/lib/search/types";
import { Icon } from "./icons";

type Dest = NavLink & { where: string };
type Filter = "todo" | SearchGroup | "pantallas";
type IconName = Parameters<typeof Icon>[0]["name"];
type Item = { key: string; title: string; sub: string; href: string; icon: IconName; image?: string | null; status?: string | null; tone?: SearchTone; dot?: string | null; kind?: SearchKind | "screen" };
type Section = { id: string; title: string; items: Item[]; more?: Filter };

/** Abre el buscador desde cualquier parte (botón de la barra, atajo de teclado). */
export const openSearch = () => window.dispatchEvent(new Event("maya:search"));

const FILTERS: { id: Filter; label: Parameters<typeof t>[1] }[] = [
  { id: "todo", label: "searchAll" },
  { id: "clientes", label: "searchClients" },
  { id: "deals", label: "searchDeals" },
  { id: "documentos", label: "searchDocs" },
  { id: "inventario", label: "searchStock" },
  { id: "pantallas", label: "searchScreens" },
];
const GROUPS: { id: SearchGroup; title: Parameters<typeof t>[1] }[] = [
  { id: "clientes", title: "searchClientsGroup" },
  { id: "deals", title: "searchDealsGroup" },
  { id: "documentos", title: "searchDocs" },
  { id: "inventario", title: "searchStockGroup" },
];
const KIND_ICON: Record<SearchKind, IconName> = {
  account: "accounts", contact: "person", deal: "deals", lead: "leads",
  quote: "document", order: "orders", po: "invoice", sipl: "ship", product: "catalog", slab: "stock",
};

const RECENT_KEY = "maya:search:recent";
type Recent = Pick<Item, "key" | "title" | "sub" | "href" | "icon" | "image">;
function readRecents(): Recent[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((r) => r && typeof r.href === "string" && r.href.startsWith("/")).slice(0, 6) : [];
  } catch {
    return [];
  }
}
function saveRecent(it: Item) {
  try {
    const r: Recent = { key: it.key, title: it.title, sub: it.sub, href: it.href, icon: it.icon, image: it.image ?? null };
    const list = [r, ...readRecents().filter((x) => x.key !== r.key)].slice(0, 6);
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    // Sin almacenamiento (modo privado): solo no se recuerda.
  }
}

function Marked({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>;
  return (
    <>
      {highlight(text, query).map((p, n) =>
        p.hit ? <mark key={n} className="rounded-[3px] bg-warning/20 px-px text-inherit">{p.t}</mark> : <span key={n}>{p.t}</span>,
      )}
    </>
  );
}

/**
 * Búsqueda global (Ctrl K / ⌘K, ADR-083): clientes y contactos, deals y leads, cotizaciones, pedidos, OC, SIPL,
 * materiales, placas y pantallas. La base aplica los permisos de cada tabla. Teclado: ↑ ↓, Enter, Tab (filtro), Esc.
 */
export function CommandPalette({ destinations, locale }: { destinations: Dest[]; locale: Locale }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("todo");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [hitsFor, setHitsFor] = useState("");
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [recents, setRecents] = useState<Recent[]>([]);
  const [i, setI] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const seq = useRef(0);

  const term = q.trim();
  const serverFilter: SearchGroup | null = filter === "todo" || filter === "pantallas" ? null : filter;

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
    if (!open) return;
    setQ(""); setFilter("todo"); setHits([]); setHitsFor(""); setFailed(false); setI(0);
    setRecents(readRecents());
    requestAnimationFrame(() => input.current?.focus());
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [open]);

  // Consulta al servidor con una pausa corta mientras se escribe; solo vale la respuesta más reciente.
  useEffect(() => {
    if (!open) return;
    const id = ++seq.current;
    if (term.length < 2 || filter === "pantallas") {
      setLoading(false);
      setFailed(false);
      setHits([]);
      setHitsFor("");
      return;
    }
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await searchEverything(term, serverFilter);
        if (id !== seq.current) return;
        setHits(res.hits);
        setHitsFor(`${filter}|${term}`);
        setFailed(Boolean(res.error));
      } catch {
        if (id === seq.current) { setHits([]); setFailed(true); }
      } finally {
        if (id === seq.current) setLoading(false);
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [open, term, filter, serverFilter]);

  const sections = useMemo<Section[]>(() => {
    const screenItems = (limit: number): Item[] =>
      filterDestinations(destinations, term, limit).map((d) => ({ key: `screen:${d.href}`, title: d.label, sub: d.where, href: d.href, icon: d.icon ?? "lists", kind: "screen" }));
    if (!term) {
      const out: Section[] = [];
      if (filter === "todo" && recents.length) out.push({ id: "recent", title: t(locale, "searchRecent"), items: recents.map((r) => ({ ...r })) });
      if (filter === "todo" || filter === "pantallas") out.push({ id: "go", title: t(locale, "searchGoTo"), items: screenItems(filter === "pantallas" ? 14 : 5) });
      return out;
    }
    if (filter === "pantallas") return [{ id: "screens", title: t(locale, "searchScreens"), items: screenItems(20) }];
    const toItem = (h: SearchHit): Item => ({ key: h.key, title: h.title, sub: h.sub, href: h.href, icon: KIND_ICON[h.kind], image: h.image, status: h.status, tone: h.tone, dot: h.dot, kind: h.kind });
    const out: Section[] = [];
    for (const g of GROUPS) {
      if (serverFilter && g.id !== serverFilter) continue;
      const items = hits.filter((h) => h.group === g.id).map(toItem);
      if (!items.length) continue;
      // En «Todo» llegan hasta 5 por tipo: si algún tipo llenó su cupo, puede haber más con el filtro.
      const full = !serverFilter && Object.values(items.reduce<Record<string, number>>((a, x) => ({ ...a, [x.kind!]: (a[x.kind!] ?? 0) + 1 }), {})).some((n) => n >= 5);
      out.push({ id: g.id, title: t(locale, g.title), items, more: full ? g.id : undefined });
    }
    if (filter === "todo") {
      const screens = screenItems(4);
      if (screens.length) {
        const first = fold(term).split(/\s+/)[0] ?? "";
        const sec: Section = { id: "screens", title: t(locale, "searchScreens"), items: screens };
        // Si el nombre de una pantalla empieza con lo escrito («pedidos»), las pantallas van primero.
        if (first && fold(screens[0].title).startsWith(first)) out.unshift(sec);
        else out.push(sec);
      }
    }
    return out;
  }, [term, filter, serverFilter, hits, recents, destinations, locale]);

  const flat = useMemo(() => sections.flatMap((s) => s.items), [sections]);
  const resultCount = term && filter !== "pantallas" ? flat.length : 0;
  const settled = !loading && (filter === "pantallas" || term.length < 2 || hitsFor === `${filter}|${term}`);

  useEffect(() => setI(0), [term, filter]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${i}"]`)?.scrollIntoView({ block: "nearest" });
  }, [i]);

  const go = useCallback((it?: Item) => {
    if (!it) return;
    if (it.kind !== "screen") saveRecent(it);
    setOpen(false);
    router.push(it.href);
  }, [router]);
  const cycle = (dir: 1 | -1) => {
    const n = FILTERS.findIndex((f) => f.id === filter);
    setFilter(FILTERS[(n + dir + FILTERS.length) % FILTERS.length].id);
  };

  if (!open) return null;
  let idx = -1;
  const status = failed
    ? t(locale, "searchFailed")
    : term.length === 1 && flat.length === 0
      ? t(locale, "searchMinChars")
      : settled && term && flat.length === 0
        ? t(locale, "noResults")
        : null;

  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-start justify-center sm:px-3 sm:pt-[10vh]" role="dialog" aria-modal="true" aria-label={t(locale, "search")}>
      <div className="absolute inset-0 bg-(--maya-neutral-black)/25 backdrop-blur-[2px]" onClick={() => setOpen(false)} style={{ animation: "maya-fade-up 140ms ease-out" }} />
      <div
        data-floating
        className="relative flex h-dvh w-full flex-col overflow-hidden bg-white shadow-(--shadow-floating) sm:h-auto sm:max-h-[78vh] sm:max-w-2xl sm:rounded-[20px]"
        style={{ animation: "maya-rise 180ms ease-out" }}
      >
        <div className="flex shrink-0 items-center gap-3 border-b border-(--border-card) px-4 sm:px-5">
          <Icon name="search" className="size-[19px] shrink-0 text-(--ink-muted)" />
          <input
            ref={input}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") { e.preventDefault(); setOpen(false); }
              else if (e.key === "ArrowDown") { e.preventDefault(); setI((x) => Math.min(x + 1, flat.length - 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setI((x) => Math.max(x - 1, 0)); }
              else if (e.key === "Enter") { e.preventDefault(); go(flat[i]); }
              else if (e.key === "Tab") { e.preventDefault(); cycle(e.shiftKey ? -1 : 1); }
            }}
            placeholder={t(locale, "searchLong")}
            aria-label={t(locale, "search")}
            aria-controls="maya-search-results"
            aria-activedescendant={flat[i] ? `maya-search-${i}` : undefined}
            role="combobox"
            aria-expanded="true"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="search"
            className="h-[60px] min-w-0 flex-1 bg-transparent text-base text-(--ink) outline-none placeholder:text-(--ink-muted) focus-visible:outline-0"
          />
          <span className="shrink-0 text-xs text-(--ink-muted)" aria-live="polite">
            {loading ? t(locale, "searchSearching") : resultCount ? (resultCount === 1 ? t(locale, "searchOneResult") : t(locale, "searchResults").replace("{n}", String(resultCount))) : ""}
          </span>
          <kbd className="hidden rounded-md bg-(--surface-subtle) px-1.5 py-0.5 text-xs text-(--ink-muted) sm:inline">Esc</kbd>
          <button type="button" onClick={() => setOpen(false)} className="shrink-0 text-sm font-medium text-(--ink) sm:hidden">
            {t(locale, "close")}
          </button>
        </div>

        <div className="maya-scroll-none flex shrink-0 gap-1.5 overflow-x-auto border-b border-(--border-card) px-3 py-2.5 sm:px-4" role="tablist" aria-label={t(locale, "search")}>
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filter === f.id}
              onClick={() => { setFilter(f.id); input.current?.focus(); }}
              className={cn(
                "shrink-0 rounded-full px-3 py-1.5 text-table transition-colors",
                filter === f.id ? "bg-(--maya-neutral-black) font-medium text-white" : "text-(--ink-muted) hover:bg-(--surface-canvas) hover:text-(--ink)",
              )}
            >
              {t(locale, f.label)}
            </button>
          ))}
        </div>

        <div ref={list} id="maya-search-results" role="listbox" className={cn("maya-scroll-quiet min-h-0 flex-1 overflow-y-auto px-2 pb-2 sm:max-h-[54vh]", loading && "opacity-70 transition-opacity")}>
          {status && <p className="px-4 py-10 text-center text-sm text-(--ink-muted)">{status}</p>}
          {!failed && sections.map((s) => (
            <div key={s.id} role="group" aria-label={s.title} className="pt-2">
              <div className="flex items-center justify-between px-3 pb-1 pt-1.5">
                <p className="text-xs text-(--ink-muted)">
                  {s.title}
                  {term && s.id !== "screens" ? <span className="ml-1.5 opacity-70">{s.items.length}</span> : null}
                </p>
                {s.more && (
                  <button type="button" onClick={() => { setFilter(s.more!); input.current?.focus(); }} className="text-xs font-medium text-(--ink) underline decoration-(--border-card) underline-offset-2 hover:decoration-(--ink)">
                    {t(locale, "searchSeeAll")}
                  </button>
                )}
              </div>
              {s.items.map((it) => {
                idx += 1;
                const n = idx;
                const on = n === i;
                return (
                  <button
                    key={it.key}
                    id={`maya-search-${n}`}
                    data-i={n}
                    type="button"
                    role="option"
                    aria-selected={on}
                    onMouseMove={() => { if (i !== n) setI(n); }}
                    onClick={() => go(it)}
                    className={cn("flex w-full items-center gap-3 rounded-[12px] px-3 py-2 text-left", on && "bg-(--surface-subtle)")}
                  >
                    {it.image ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={it.image} alt="" className="size-9 shrink-0 rounded-[10px] bg-(--surface-canvas) object-cover" loading="lazy" />
                    ) : (
                      <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-[10px] text-(--ink-muted)", on ? "bg-white" : "bg-(--surface-canvas)")}>
                        <Icon name={it.icon} className="size-[17px]" />
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-(--ink)"><Marked text={it.title} query={term} /></span>
                      {it.sub && <span className="block truncate text-xs text-(--ink-muted)"><Marked text={it.sub} query={term} /></span>}
                    </span>
                    {it.status && (
                      <Badge tone={it.tone ?? "neutral"} className="hidden shrink-0 items-center gap-1.5 sm:inline-flex">
                        {it.dot && <span aria-hidden className="size-1.5 rounded-full" style={{ backgroundColor: it.dot }} />}
                        {it.status}
                      </Badge>
                    )}
                    {on && <kbd className="hidden shrink-0 rounded-md bg-white px-1.5 py-0.5 text-xs text-(--ink-muted) shadow-[inset_0_0_0_1px_var(--border-card)] sm:inline">Enter</kbd>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        <div className="hidden shrink-0 items-center gap-4 border-t border-(--border-card) bg-(--surface-canvas) px-5 py-2.5 text-xs text-(--ink-muted) sm:flex">
          <span><kbd className="mr-1 rounded-md bg-white px-1.5">↑</kbd><kbd className="mr-1.5 rounded-md bg-white px-1.5">↓</kbd>{t(locale, "searchMove")}</span>
          <span><kbd className="mr-1.5 rounded-md bg-white px-1.5">Enter</kbd>{t(locale, "searchOpen")}</span>
          <span><kbd className="mr-1.5 rounded-md bg-white px-1.5">Tab</kbd>{t(locale, "searchFilter")}</span>
          <span className="flex-1" />
          <span>{t(locale, "searchRoleNote")}</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
