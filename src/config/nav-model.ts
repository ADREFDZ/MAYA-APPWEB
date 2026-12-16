/**
 * Navegación única (rediseño fase 1, rama 2 — ADR-082): un mismo modelo para el menú de sección, las migas de pan
 * y el buscador de pantallas (Ctrl K) en todos los espacios. Funciones puras: se prueban sin navegador.
 */
import { ADMIN_ITEMS, SPACES, type IconName, type NavItem, type SpaceKey } from "./navigation";
import { SPS_SECTIONS, activeSection, sectionHref, type SpsSection } from "./sps-nav";
import { findScreen } from "./erp-screens";
import { pick, type Locale } from "@/lib/i18n";

export type NavLink = { href: string; label: string; icon?: IconName; crm?: boolean };
export type NavGroup = { title?: string; links: NavLink[] };
export type NavSection = { key: string; label: string; href: string; icon?: IconName; groups: NavGroup[] };
export type Crumb = { label: string; href?: string };

type Access = { has: (p?: string | string[]) => boolean; allowItem: (i: NavItem) => boolean; sysAdmin?: boolean };

const itemLabel = (i: NavItem, locale: Locale) => (locale === "en" ? (i.labelEn ?? i.label) : i.label);
const pathOf = (href: string) => href.split("?")[0];

export const SPACE_TITLE: Record<SpaceKey, { es: string; en: string }> = {
  inicio: { es: "Inicio", en: "Home" },
  crm: { es: "CRM", en: "CRM" },
  whatsapp: { es: "WhatsApp", en: "WhatsApp" },
  erp: { es: "ERP", en: "ERP" },
  admin: { es: "Administración", en: "Administration" },
};

/** Menú de un espacio que no es el ERP: una lista plana (solo lo que ya existe y lo que permite el rol). */
export function flatMenu(space: SpaceKey, access: Access, locale: Locale): NavLink[] {
  const items = space === "admin" ? ADMIN_ITEMS : (SPACES.find((s) => s.key === space)?.items ?? []);
  return items.filter((i) => i.ready && access.allowItem(i)).map((i) => ({ href: i.href, label: itemLabel(i, locale), icon: i.icon }));
}

/** Menú del ERP: sus ocho secciones (como SPS) con sus grupos; solo pantallas que ya existen y que el rol puede abrir. */
export function erpMenu(access: Access, locale: Locale): NavSection[] {
  return SPS_SECTIONS.map((s) => ({
    key: s.key,
    label: pick(s, locale),
    href: sectionHref(s.key),
    icon: s.icon,
    groups: s.groups
      .map((g) => ({ title: pick(g, locale), links: g.links.filter((l) => l.href && access.has(l.permission)).map((l) => ({ href: l.href!, label: pick(l, locale), crm: l.crm })) }))
      .filter((g) => g.links.length > 0),
  })).filter((s) => s.groups.length > 0);
}

/** Qué enlace del menú corresponde a la dirección: misma ruta y mismos parámetros; si no, el prefijo más largo. */
export function activeHref(links: string[], pathname: string, search: URLSearchParams | null): string | undefined {
  const exact = links.find((h) => {
    const u = new URL(h, "http://x");
    if (u.pathname !== pathname) return false;
    return [...u.searchParams.entries()].every(([k, v]) => search?.get(k) === v);
  });
  if (exact) return exact;
  const plain = links.find((h) => !h.includes("?") && h === pathname);
  if (plain) return plain;
  return links
    .filter((h) => pathname.startsWith(`${pathOf(h)}/`) || pathname === pathOf(h))
    .sort((a, b) => pathOf(b).length - pathOf(a).length || a.length - b.length)[0];
}

/**
 * Migas de pan: espacio › sección (ERP) › pantalla › documento. El último tramo de una pantalla de detalle
 * (pedido, SIPL…) lo pone la página con su título (`detail`).
 */
export function breadcrumbs(opts: { space: SpaceKey; pathname: string; search: URLSearchParams | null; access: Access; locale: Locale; preferredSection?: string | null; detail?: string | null }): Crumb[] {
  const { space, pathname, search, access, locale, detail } = opts;
  const home = { label: pick(SPACE_TITLE[space], locale), href: space === "inicio" ? "/" : space === "erp" ? "/erp" : space === "admin" ? "/admin" : undefined };
  if (space === "inicio") return [{ label: home.label }];
  const out: Crumb[] = [home];
  let matched: NavLink | undefined;
  if (space === "erp") {
    const sec: SpsSection | undefined = activeSection(pathname, opts.preferredSection);
    if (sec) {
      out.push({ label: pick(sec, locale), href: sectionHref(sec.key) });
      const links = erpMenu(access, locale).find((s) => s.key === sec.key)?.groups.flatMap((g) => g.links) ?? [];
      const href = activeHref(links.map((l) => l.href), pathname, search);
      matched = links.find((l) => l.href === href);
      if (!matched) {
        const screen = findScreen(pathname);
        const tab = screen?.tabs.find((t) => t.href && activeHref([t.href], pathname, search));
        if (screen) matched = { href: tab?.href ?? pathname, label: pick(screen, locale) };
      }
    }
  } else {
    const links = flatMenu(space, access, locale);
    const href = activeHref(links.map((l) => l.href), pathname, search);
    matched = links.find((l) => l.href === href);
  }
  const isHomeOfSection = out.length > 1 && out[out.length - 1].href === pathname;
  if (matched && !isHomeOfSection && matched.href !== out[out.length - 1]?.href) out.push({ label: matched.label, href: matched.href });
  const deeper = matched ? pathname !== pathOf(matched.href) && pathname.startsWith(`${pathOf(matched.href)}/`) : false;
  if (detail && (deeper || !matched)) out.push({ label: detail });
  const last = out[out.length - 1];
  out[out.length - 1] = { label: last.label };
  return out;
}

/** Todas las pantallas a las que puede ir la persona, para el buscador (Ctrl K). Sin repetir rutas. */
export function destinations(spaces: { crm: boolean; whatsapp: boolean; erp: boolean; admin: boolean }, access: Access, locale: Locale): (NavLink & { where: string })[] {
  const out: (NavLink & { where: string })[] = [{ href: "/", label: pick(SPACE_TITLE.inicio, locale), icon: "home", where: "" }];
  const seen = new Set<string>(["/"]);
  const add = (l: NavLink, where: string) => {
    if (seen.has(l.href)) return;
    seen.add(l.href);
    out.push({ ...l, where });
  };
  for (const k of ["crm", "whatsapp", "admin"] as const) if (spaces[k]) for (const l of flatMenu(k, access, locale)) add(l, pick(SPACE_TITLE[k], locale));
  if (spaces.erp) {
    add({ href: "/erp", label: locale === "en" ? "ERP Home" : "Inicio del ERP", icon: "erp" }, "ERP");
    for (const s of erpMenu(access, locale)) {
      add({ href: s.href, label: locale === "en" ? `${s.label} home` : `Inicio de ${s.label}`, icon: s.icon }, "ERP");
      for (const g of s.groups)
        for (const l of g.links) {
          // Una pantalla que vive en varios menús se muestra en el suyo (el de su ruta: /erp/sales/… → Ventas).
          const own = pathOf(l.href).startsWith(`${s.href}/`);
          const prev = out.find((d) => d.href === l.href);
          if (prev && own) prev.where = `ERP · ${s.label}`;
          else add({ ...l, icon: l.icon ?? s.icon }, `ERP · ${s.label}`);
        }
    }
  }
  return out;
}

/** Quita acentos y mayúsculas para buscar «configuracion» y encontrar «Configuración». */
export const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Filtra destinos por palabras: todas deben aparecer en el nombre o en dónde vive; primero los que empiezan igual. */
export function filterDestinations<T extends { label: string; where: string }>(list: T[], query: string, limit = 12): T[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return list.slice(0, limit);
  return list
    .map((d) => ({ d, hay: fold(`${d.label} ${d.where}`), name: fold(d.label) }))
    .filter((x) => words.every((w) => x.hay.includes(w)))
    .map((x) => ({ ...x, score: x.name.startsWith(words[0]) ? 0 : x.name.includes(words[0]) ? 1 : 2 }))
    .sort((a, b) => a.score - b.score || a.name.length - b.name.length)
    .slice(0, limit)
    .map((x) => x.d);
}
