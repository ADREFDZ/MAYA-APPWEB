"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { rememberSection, rememberedSection } from "@/lib/nav-history";
import { cn } from "@/components/ui";
import type { NavItem, Space } from "@/config/navigation";
import { SPS_SECTIONS, activeSection, sectionHref } from "@/config/sps-nav";
import { isTabActive, type ErpScreen } from "@/config/erp-screens";
import { pick, t, type Locale } from "@/lib/i18n";
import { Icon } from "./icons";

/** Menú del espacio (CRM o ERP): sus páginas con ícono; las que aún no existen aparecen como «Próximo». */
export function SpaceSidebar({ space, locale, allowItem, onCollapse }: { space: Space; locale: Locale; allowItem: (i: NavItem) => boolean; onCollapse: () => void }) {
  const label = (i: NavItem) => (locale === "en" ? (i.labelEn ?? i.label) : i.label);
  const pathname = usePathname();
  const items = space.items.filter(allowItem);
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-4">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-(--ink)">{locale === "en" ? (space.titleEn ?? space.title) : space.title}</p>
        </div>
        <button
          type="button"
          onClick={onCollapse}
          aria-label={t(locale, "hideMenu")}
          title={t(locale, "hideMenu")}
          className="flex size-7 shrink-0 items-center justify-center rounded-full text-(--ink-muted) transition-colors hover:bg-(--surface-subtle) hover:text-(--ink)"
        >
          <Icon name="collapse" className="size-3.5" />
        </button>
      </div>
      <nav aria-label={space.title} className="flex-1 space-y-0.5 overflow-y-auto px-2 py-2">
        {items.map((item) => {
          const active = item.href === "/erp" ? pathname === "/erp" : pathname.startsWith(item.href);
          if (!item.ready) {
            return (
              <div key={item.href} title={item.phase ? `${t(locale, "phase")} ${item.phase}` : t(locale, "soon")} className="flex cursor-default items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] text-(--ink-muted)/50">
                <Icon name={item.icon ?? "leads"} className="size-4" />
                <span className="min-w-0 flex-1 truncate">{label(item)}</span>
              </div>
            );
          }
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "relative flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium transition-colors",
                active ? "bg-(--surface-subtle) text-(--ink)" : "text-(--ink-muted) hover:bg-(--surface-canvas) hover:text-(--ink)",
              )}
            >
              {active && <span className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-(--maya-neutral-black)" style={{ animation: "maya-grow-y 220ms ease-out" }} aria-hidden />}
              <Icon name={item.icon ?? "leads"} className="size-4" />
              <span className="truncate">{label(item)}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

/**
 * Menú lateral del ERP (ADR-036): solo las pestañas de la pantalla en la que estás (como las pestañas de SPS).
 * Las demás secciones se abren desde la barra superior; aquí no aparecen rutas de otras partes.
 */
export function ErpSidebar({ screen, locale, can, onCollapse }: { screen: ErpScreen; locale: Locale; can: (p?: string | string[]) => boolean; onCollapse: () => void }) {
  const pathname = usePathname();
  const search = useSearchParams();
  const tabs = screen.tabs.filter((tab) => !tab.href || can(tab.permission));
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-4">
        <p className="min-w-0 truncate text-sm font-medium text-(--ink)">{pick(screen, locale)}</p>
        <button
          type="button"
          onClick={onCollapse}
          aria-label={t(locale, "hideMenu")}
          title={t(locale, "hideMenu")}
          className="flex size-7 shrink-0 items-center justify-center rounded-full text-(--ink-muted) transition-colors hover:bg-(--surface-subtle) hover:text-(--ink)"
        >
          <Icon name="collapse" className="size-3.5" />
        </button>
      </div>
      <nav aria-label={pick(screen, locale)} className="flex-1 space-y-0.5 overflow-y-auto px-2 py-2">
        {tabs.map((tab) => {
          const label = pick(tab, locale);
          if (!tab.href) {
            return (
              <div key={tab.en} title={tab.phase ? `${t(locale, "phase")} ${tab.phase}` : t(locale, "soon")} className="flex cursor-default items-center rounded-xl px-3 py-2 text-[13px] text-(--ink-muted)/50">
                <span className="min-w-0 flex-1 truncate">{label}</span>
              </div>
            );
          }
          const active = isTabActive(screen, tab, pathname, search);
          return (
            <Link
              key={tab.en}
              href={tab.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "relative flex items-center rounded-xl px-3 py-2 text-[13px] font-medium transition-colors",
                active ? "bg-(--surface-subtle) text-(--ink)" : "text-(--ink-muted) hover:bg-(--surface-canvas) hover:text-(--ink)",
              )}
            >
              {active && <span className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-(--maya-neutral-black)" aria-hidden />}
              <span className="min-w-0 flex-1 truncate">{label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

/** Barra de menús del ERP, en el mismo orden que la barra superior de SPS. */
export function ErpTopMenu({ locale }: { locale: Locale }) {
  const pathname = usePathname();
  const [preferred, setPreferred] = useState<string | null>(null);
  // El menú desde el que entró la persona se recuerda en esta pestaña (al abrir su «Home» o al usar la barra).
  useEffect(() => {
    // Solo al abrir el «Home» de un menú: así una pantalla compartida conserva el menú desde el que se llegó.
    const own = SPS_SECTIONS.find((s) => pathname === sectionHref(s.key));
    if (own) rememberSection(own.key);
    setPreferred(rememberedSection());
  }, [pathname]);
  const current = activeSection(pathname, preferred);
  return (
    <nav aria-label="ERP" className="hidden min-w-0 items-center gap-0.5 overflow-x-auto lg:flex">
      <Link
        href="/erp"
        aria-current={pathname === "/erp" ? "page" : undefined}
        className={cn("rounded-full px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors", pathname === "/erp" ? "bg-white text-(--ink) shadow-sm" : "text-(--ink-muted) hover:bg-white hover:text-(--ink)")}
      >
        {t(locale, "home")}
      </Link>
      {SPS_SECTIONS.map((s) => {
        const active = current?.key === s.key;
        return (
          <Link
            key={s.key}
            href={sectionHref(s.key)}
            aria-current={active ? "page" : undefined}
            className={cn("rounded-full px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors", active ? "bg-white text-(--ink) shadow-sm" : "text-(--ink-muted) hover:bg-white hover:text-(--ink)")}
          >
            {pick(s, locale)}
          </Link>
        );
      })}
    </nav>
  );
}
