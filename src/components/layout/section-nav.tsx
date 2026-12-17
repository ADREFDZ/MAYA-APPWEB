"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { cn } from "@/components/ui";
import { activeHref, erpMenu, flatMenu, type NavSection } from "@/config/nav-model";
import { ALL_ERP_LINKS, ERP_PROGRESS, areaOf } from "@/config/erp-menu";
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
 * CRM, WhatsApp y Administración: lista plana. ERP: sus áreas de trabajo (ADR-089); el área actual abierta y,
 * bajo la pantalla actual, sus vistas.
 */
const SUBTITLE: Partial<Record<SpaceKey, { es: string; en: string }>> = {
  crm: { es: "Leads, deals, agenda y cuentas", en: "Leads, deals, agenda and accounts" },
  whatsapp: { es: "Bandeja, solicitudes y asistente", en: "Inbox, requests and assistant" },
  erp: { es: "Ventas, inventario, compras y finanzas", en: "Sales, inventory, purchasing and finance" },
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
  const current = areaOf(pathname)?.key;
  // Configuración no vive en el menú (se entra por el engranaje); estando dentro, se muestra para moverse entre sus pantallas.
  const sections = erpMenu(access, locale, current === "configuracion");
  const [open, setOpen] = useState<Set<string>>(new Set(current ? [current] : []));
  // Al cambiar de área se abre la nueva sin cerrar las que la persona abrió.
  useEffect(() => {
    if (current) setOpen((o) => (o.has(current) ? o : new Set([...o, current])));
  }, [current]);
  useEffect(() => {
    const id = window.setTimeout(() => document.querySelector<HTMLElement>("[data-section-nav] [aria-current='page']")?.scrollIntoView({ block: "nearest" }), 220);
    return () => window.clearTimeout(id);
  }, [pathname]);
  const toggle = (k: string) => setOpen((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  return (
    <div className="flex min-h-full flex-col">
      <div className="space-y-1">
        <Link href="/erp" onClick={onNavigate} aria-current={pathname === "/erp" ? "page" : undefined} className={rowCls(pathname === "/erp")}>
          <Icon name="erp" className="size-[18px] shrink-0" />
          <span className="flex-1">{t(locale, "erpHome")}</span>
        </Link>
        {sections.map((s) => (
          <AreaBlock key={s.key} area={s} isCurrent={s.key === current} open={open.has(s.key)} onToggle={() => toggle(s.key)} pathname={pathname} search={search} locale={locale} onNavigate={onNavigate} />
        ))}
      </div>
      <div className="mt-auto px-3 pt-6 text-xs leading-relaxed text-(--ink-muted)">
        <p>{t(locale, "erpSoon")}</p>
        {access.has(ERP_PROGRESS.permission) && (
          <Link href={ERP_PROGRESS.href} onClick={onNavigate} className="mt-1 inline-block font-medium text-(--ink) underline decoration-(--border-card) underline-offset-4 hover:decoration-(--ink)">
            {t(locale, "viewProgress")}
          </Link>
        )}
      </div>
    </div>
  );
}

const pathOf = (href: string) => href.split("?")[0];

function AreaBlock({ area, isCurrent, open, onToggle, pathname, search, locale, onNavigate }: {
  area: NavSection; isCurrent: boolean; open: boolean; onToggle: () => void; pathname: string; search: URLSearchParams; locale: Locale; onNavigate?: () => void;
}) {
  const active = isCurrent ? activeHref(area.links.map((l) => l.href), pathname, search) : undefined;
  const screen = isCurrent ? findScreen(pathname) : undefined;
  // Vistas de la pantalla actual: solo las de esa misma pantalla (no saltos a otras, que ya están en el menú).
  const viewsOf = (href: string) =>
    (screen?.tabs ?? []).filter((tab) => {
      if (!tab.href || ALL_ERP_LINKS.includes(tab.href)) return false;
      const p = pathOf(tab.href);
      return p === pathOf(href) || p.startsWith(`${pathOf(href)}/`);
    });
  const panel = `erp-area-${area.key}`;
  return (
    <div className="pt-1">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={panel}
        className={cn(rowCls(false), "w-full text-left", isCurrent && "font-medium text-(--ink)")}
      >
        <Icon name={area.icon ?? "lists"} className="size-[18px] shrink-0" />
        <span className="min-w-0 flex-1 truncate">{area.label}</span>
        <Icon name="chevron" className={cn("size-3.5 shrink-0 transition-transform duration-200", open ? "" : "-rotate-90")} />
      </button>
      {open && (
        <div id={panel} className="ml-[21px] mt-0.5 space-y-0.5 border-l border-(--border-card) pl-2" style={{ animation: "maya-fade-up 180ms ease-out" }}>
          {area.links.map((l) => {
            const on = l.href === active;
            const views = on ? viewsOf(l.href) : [];
            return (
              <div key={l.href}>
                <Link href={l.href} onClick={onNavigate} aria-current={on ? "page" : undefined} className={cn(rowCls(on), "min-h-9 py-1.5")}>
                  <span className="min-w-0 flex-1 leading-snug">{l.label}</span>
                </Link>
                {views.length > 0 && screen && (
                  <div className="ml-3 space-y-0.5 py-0.5">
                    {views.map((tab) => {
                      const tOn = isTabActive(screen, tab, pathname, search);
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
      )}
    </div>
  );
}
