/**
 * Navegación única (rediseño fase 1, rama 2 — ADR-082): un mismo modelo para el menú de sección, las migas de pan
 * y el buscador de pantallas (Ctrl K) en todos los espacios. Funciones puras: se prueban sin navegador.
 */
import { ADMIN_ITEMS, SPACES, type IconName, type NavItem, type SpaceKey } from "./navigation";
import { ERP_AREAS, ERP_CONFIG, ERP_CONFIG_HOME, areaOf, type ErpArea } from "./erp-menu";
import { findScreen } from "./erp-screens";
import { pick, type Locale } from "@/lib/i18n";

export type NavLink = { href: string; label: string; icon?: IconName; crm?: boolean };
export type NavGroup = { title?: string; links: NavLink[] };
export type NavSection = { key: string; label: string; icon?: IconName; links: NavLink[] };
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

const areaSection = (a: ErpArea, access: Access, locale: Locale): NavSection => ({
  key: a.key,
  label: pick(a, locale),
  icon: a.icon,
  links: a.links.filter((l) => access.has(l.permission)).map((l) => ({ href: l.href, label: pick(l, locale) })),
});

/**
 * Menú del ERP por área (ADR-089): solo pantallas que existen y que el rol puede abrir; áreas vacías no se muestran.
 * `withConfig`: agrega Configuración (solo se muestra estando dentro de ella; se entra por el engranaje).
 */
export function erpMenu(access: Access, locale: Locale, withConfig = false): NavSection[] {
  return [...ERP_AREAS, ...(withConfig ? [ERP_CONFIG] : [])].map((a) => areaSection(a, access, locale)).filter((s) => s.links.length > 0);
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
export function breadcrumbs(opts: { space: SpaceKey; pathname: string; search: URLSearchParams | null; access: Access; locale: Locale; detail?: string | null }): Crumb[] {
  const { space, pathname, search, access, locale, detail } = opts;
  const home = { label: pick(SPACE_TITLE[space], locale), href: space === "inicio" ? "/" : space === "erp" ? "/erp" : space === "admin" ? "/admin" : undefined };
  if (space === "inicio") return [{ label: home.label }];
  const out: Crumb[] = [home];
  let matched: NavLink | undefined;
  if (space === "erp") {
    const area = areaOf(pathname);
    // El inicio de Configuración es el área misma: ERP › Configuración.
    if (pathname === ERP_CONFIG_HOME) return [home, { label: pick(ERP_CONFIG, locale) }];
    if (area) {
      // El área no tiene pantalla propia: es un rótulo de la miga, sin enlace.
      out.push({ label: pick(area, locale) });
      const links = areaSection(area, access, locale).links;
      const href = activeHref(links.map((l) => l.href), pathname, search);
      matched = links.find((l) => l.href === href);
      const screen = findScreen(pathname);
      if (!matched && screen) matched = { href: pathname, label: pick(screen, locale) };
    }
  } else {
    const links = flatMenu(space, access, locale);
    const href = activeHref(links.map((l) => l.href), pathname, search);
    matched = links.find((l) => l.href === href);
  }
  if (matched && matched.href !== out[out.length - 1]?.href) out.push({ label: matched.label, href: matched.href });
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
    for (const s of erpMenu(access, locale, true)) for (const l of s.links) add({ ...l, icon: l.icon ?? s.icon }, `ERP · ${s.label}`);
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
