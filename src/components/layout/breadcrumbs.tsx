"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { breadcrumbs } from "@/config/nav-model";
import type { NavItem, SpaceKey } from "@/config/navigation";
import { rememberedSection } from "@/lib/nav-history";
import { t, type Locale } from "@/lib/i18n";
import { Icon } from "./icons";

type Access = { has: (p?: string | string[]) => boolean; allowItem: (i: NavItem) => boolean };
const EVT = "maya:page-crumb";

/** Una página de detalle pone su nombre en las migas de pan: <PageCrumb label="Pedido 1543" />. */
export function PageCrumb({ label }: { label: string }) {
  useEffect(() => {
    window.dispatchEvent(new CustomEvent(EVT, { detail: label }));
  }, [label]);
  return null;
}

/** Título de la pestaña sin « · MAYA» (respaldo cuando la página no pone su nombre). */
const docTitle = () => document.title.replace(/\s*·\s*MAYA\s*$/, "").trim() || null;

export function Breadcrumbs({ space, access, locale }: { space: SpaceKey; access: Access; locale: Locale }) {
  const pathname = usePathname();
  const search = useSearchParams();
  const [detail, setDetail] = useState<{ path: string; label: string | null; own: boolean }>({ path: "", label: null, own: false });
  useEffect(() => {
    const onCrumb = (e: Event) => setDetail({ path: window.location.pathname, label: String((e as CustomEvent).detail), own: true });
    window.addEventListener(EVT, onCrumb);
    return () => window.removeEventListener(EVT, onCrumb);
  }, []);
  useEffect(() => {
    // Sin <PageCrumb>, el título de la pestaña (llega un momento después de navegar).
    const read = () => setDetail((d) => (d.own && d.path === pathname ? d : { path: pathname, label: docTitle(), own: false }));
    read();
    const el = document.querySelector("title");
    const obs = el ? new MutationObserver(read) : null;
    if (el && obs) obs.observe(el, { childList: true });
    return () => obs?.disconnect();
  }, [pathname]);

  const [pref, setPref] = useState<string | null>(null);
  useEffect(() => setPref(rememberedSection()), [pathname]);
  const crumbs = breadcrumbs({ space, pathname, search, access, locale, preferredSection: pref, detail: detail.path === pathname ? detail.label : null });
  // Un título genérico igual a la pantalla no se repite (p. ej. «Pedidos › Pedidos»).
  const shown = crumbs.filter((c, i) => i === 0 || c.label !== crumbs[i - 1].label);
  return (
    <nav aria-label={t(locale, "breadcrumb")} className="flex min-w-0 items-center gap-1.5 text-table text-(--ink-muted)">
      {shown.map((c, i) => (
        <span key={`${i}-${c.label}`} className="flex min-w-0 items-center gap-1.5">
          {i > 0 && <Icon name="chevron" className="size-3 shrink-0 -rotate-90 opacity-60" />}
          {c.href ? (
            <Link href={c.href} className="truncate hover:text-(--ink)">{c.label}</Link>
          ) : (
            <span aria-current="page" className="truncate font-medium text-(--ink)">{c.label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}
