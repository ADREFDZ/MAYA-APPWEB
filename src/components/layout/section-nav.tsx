"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { cn } from "@/components/ui";
import { activeHref, erpMenu, flatMenu, type NavLink, type NavSection } from "@/config/nav-model";
import { activeSection } from "@/config/sps-nav";
import { findScreen, isTabActive } from "@/config/erp-screens";
import type { NavItem, SpaceKey } from "@/config/navigation";
import { pick, t, type Locale } from "@/lib/i18n";
import { Icon } from "./icons";

type Access = { has: (p?: string | string[]) => boolean; allowItem: (i: NavItem) => boolean };

const rowCls = (active: boolean) =>
  cn(
    "relative flex min-h-10 items-center gap-3 rounded-[12px] px-3 py-2 text-sm transition-colors",
    active ? "bg-(--surface-subtle) font-medium text-(--ink)" : "text-(--ink-muted) hover:bg-(--surface-canvas) hover:text-(--ink)",
  );

/**
 * Menú de la sección (rediseño, ADR-082): siempre visible y con la misma forma en todos los espacios.
 * CRM, WhatsApp y Administración: lista plana. ERP: sus ocho secciones (como SPS); la sección actual abierta
 * con sus grupos y, bajo la pantalla actual, sus pestañas.
 */
const SUBTITLE: Partial<Record<SpaceKey, { es: string; en: string }>> = {
  crm: { es: "Leads, deals, agenda y cuentas", en: "Leads, deals, agenda and accounts" },
  whatsapp: { es: "Bandeja, solicitudes y asistente", en: "Inbox, requests and assistant" },
  erp: { es: "Ventas, compras, inventario y contabilidad", en: "Sales, purchasing, inventory and accounting" },
  admin: { es: "Usuarios, permisos y catálogos", en: "Users, permissions and catalogs" },
};

export function SectionNav({ space, access, locale, title, onNavigate, onCollapse }: { space: SpaceKey; access: Access; locale: Locale; title: string; onNavigate?: () => void; onCollapse?: () => void }) {
  const sub = SUBTITLE[space];
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start gap-2 px-3 pb-4">
        <div className="min-w-0 flex-1">
          <p className="text-base font-medium leading-snug text-(--ink)">{title}</p>
          {sub && <p className="mt-1 text-xs leading-snug text-(--ink-muted)">{pick(sub, locale)}</p>}
        </div>
        {onCollapse && (
          <button type="button" onClick={onCollapse} aria-label={t(locale, "hideMenu")} title={t(locale, "hideMenu")} className="-mr-1 flex size-8 shrink-0 items-center justify-center rounded-full text-(--ink-muted) hover:bg-(--surface-canvas) hover:text-(--ink)">
            <Icon name="collapse" className="size-3.5" />
          </button>
        )}
      </div>
      <nav aria-label={title} data-section-nav className="-mx-1 flex-1 maya-scroll-quiet space-y-1 overflow-y-auto px-1 pb-5">
        {space === "erp" ? <ErpNav access={access} locale={locale} onNavigate={onNavigate} /> : <FlatNav space={space} access={access} locale={locale} onNavigate={onNavigate} />}
      </nav>
    </div>
  );
}

function FlatNav({ space, access, locale, onNavigate }: { space: SpaceKey; access: Access; locale: Locale; onNavigate?: () => void }) {
  const pathname = usePathname();
  const search = useSearchParams();
  const links = flatMenu(space, access, locale);
  const active = activeHref(links.map((l) => l.href), pathname, search);
  return (
    <>
      {links.map((l) => (
        <Link key={l.href} href={l.href} onClick={onNavigate} aria-current={l.href === active ? "page" : undefined} className={rowCls(l.href === active)}>
          <Icon name={l.icon ?? "leads"} className="size-[18px] shrink-0" />
          <span className="min-w-0 flex-1 truncate">{l.label}</span>
        </Link>
      ))}
    </>
  );
}

function ErpNav({ access, locale, onNavigate }: { access: Access; locale: Locale; onNavigate?: () => void }) {
  const pathname = usePathname();
  const search = useSearchParams();
  const sections = erpMenu(access, locale);
  // La sección es la dueña de la ruta (/erp/sales/… → Ventas): así el menú y las migas siempre coinciden.
  const current = activeSection(pathname)?.key;
  const [open, setOpen] = useState<Set<string>>(new Set(current ? [current] : []));
  // Al cambiar de sección se abre solo la nueva (acordeón) y la pantalla actual queda a la vista.
  useEffect(() => {
    if (current) setOpen(new Set([current]));
  }, [current]);
  useEffect(() => {
    const id = window.setTimeout(() => document.querySelector<HTMLElement>("[data-section-nav] [aria-current='page']")?.scrollIntoView({ block: "center" }), 220);
    return () => window.clearTimeout(id);
  }, [pathname, current, open]);
  const toggle = (k: string) => setOpen((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  return (
    <>
      <Link href="/erp" onClick={onNavigate} aria-current={pathname === "/erp" ? "page" : undefined} className={rowCls(pathname === "/erp")}>
        <Icon name="erp" className="size-[18px] shrink-0" />
        <span className="flex-1">{locale === "en" ? "ERP Home" : "Inicio del ERP"}</span>
      </Link>
      {sections.map((s) => (
        <SectionBlock key={s.key} section={s} isCurrent={s.key === current} open={open.has(s.key)} onToggle={() => toggle(s.key)} pathname={pathname} search={search} locale={locale} onNavigate={onNavigate} />
      ))}
    </>
  );
}

function SectionBlock({ section, isCurrent, open, onToggle, pathname, search, locale, onNavigate }: {
  section: NavSection; isCurrent: boolean; open: boolean; onToggle: () => void; pathname: string; search: URLSearchParams; locale: Locale; onNavigate?: () => void;
}) {
  const links = section.groups.flatMap((g) => g.links);
  const active = isCurrent ? activeHref(links.map((l) => l.href), pathname, search) : undefined;
  const screen = isCurrent ? findScreen(pathname) : undefined;
  const tabs = (screen?.tabs ?? []).filter((t) => t.href && !links.some((l) => l.href === t.href));
  return (
    <div className="pt-1">
      <div className="flex items-center">
        <Link
          href={section.href}
          onClick={onNavigate}
          aria-current={pathname === section.href ? "page" : undefined}
          className={cn(rowCls(pathname === section.href), "flex-1", isCurrent && pathname !== section.href && "text-(--ink)")}
        >
          <Icon name={section.icon ?? "lists"} className="size-[18px] shrink-0" />
          <span className="min-w-0 flex-1 truncate">{section.label}</span>
        </Link>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-label={open ? t(locale, "hideMenu") : t(locale, "showMenu")}
          className="flex size-8 shrink-0 items-center justify-center rounded-full text-(--ink-muted) hover:bg-white hover:text-(--ink)"
        >
          <Icon name="chevron" className={cn("size-3.5 transition-transform duration-200", open ? "" : "-rotate-90")} />
        </button>
      </div>
      {open && (
        <div className="ml-[24px] mt-1 space-y-0.5 border-l border-(--border-card) pl-2" style={{ animation: "maya-fade-up 180ms ease-out" }}>
          {section.groups.map((g, gi) => (
            <div key={`${section.key}-${gi}`}>
              {section.groups.length > 1 && g.title && <p className="px-3 pb-1 pt-2 text-xs text-(--ink-muted)">{g.title}</p>}
              {g.links.map((l: NavLink) => {
                const on = l.href === active;
                return (
                  <div key={`${section.key}-${l.href}`}>
                    <Link href={l.href} onClick={onNavigate} aria-current={on ? "page" : undefined} className={rowCls(on)}>
                      <span className="min-w-0 flex-1 leading-snug">{l.label}</span>
                      {l.crm && <span className="shrink-0 rounded-full bg-(--surface-subtle) px-1.5 text-xs text-(--ink-muted)">CRM</span>}
                    </Link>
                    {on && tabs.length > 0 && (
                      <div className="ml-3 space-y-0.5 py-0.5">
                        {tabs.map((tab) => {
                          const tOn = screen ? isTabActive(screen, tab, pathname, search) : false;
                          return (
                            <Link key={tab.href} href={tab.href!} onClick={onNavigate} aria-current={tOn ? "page" : undefined} className={cn("block rounded-[10px] px-3 py-1.5 text-table leading-snug", tOn ? "font-medium text-(--ink)" : "text-(--ink-muted) hover:text-(--ink)")}>
                              {pick(tab, locale)}
                            </Link>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
