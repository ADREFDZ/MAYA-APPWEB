"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { trackVisit } from "@/lib/nav-history";
import { Suspense, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { MayaLogo, Tooltip, cn } from "@/components/ui";
import { Popover, MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/menu";
import { Avatar } from "@/components/ui/display";
import { SPACES, activeSpace, spaceAccess, type SpaceKey } from "@/config/navigation";
import { destinations } from "@/config/nav-model";
import { SPRING } from "@/lib/motion";
import { Icon } from "./icons";
import { HEADER_BTN } from "./header-btn";
import { LOCALES, LOCALE_NAME, t, type Locale } from "@/lib/i18n";
import { setLanguage } from "@/lib/i18n/actions";
import { hideLanguageCurtain, showLanguageCurtain } from "./language-curtain";
import { useToast } from "@/components/ui/toast";
import { SectionNav } from "./section-nav";
import { Breadcrumbs } from "./breadcrumbs";
import { CommandPalette, openSearch } from "./command-palette";
import { Drawer } from "@/components/ui/overlay";
import { NotificationsBell, type NotificationItem } from "./notifications-bell";
import { TasksButton } from "./tasks-button";
import type { PendingItem } from "@/lib/tasks";
import type { NotificationSettings } from "@/lib/notifications/events";

export type ShellUser = { id?: string; name: string; email: string; roles: string[] };

const SIDEBAR_KEY = "maya.sidebar.collapsed";


/**
 * Estructura de la app (rediseño, ADR-082/087): riel de espacios (logo, Inicio, CRM, WhatsApp, ERP) ·
 * menú de la sección siempre visible (plegable) · barra con migas de pan, búsqueda (Ctrl K) y, arriba a la
 * derecha, avisos, configuración (engranaje, solo con permiso de Admin) y perfil · pantalla.
 * En celular: barra inferior con los espacios y el menú de la sección en un panel. Cada quien ve solo lo de sus permisos.
 */
export function AppShell({
  user,
  locale,
  permissions,
  notifications,
  names,
  sound,
  tasks,
  children,
}: {
  user: ShellUser;
  locale: Locale;
  permissions: string[];
  notifications: NotificationItem[];
  names: Record<string, string>;
  /** Sonido de avisos (ver NotificationsBell). */
  sound?: { on: boolean; settings: NotificationSettings };
  /** Mis pendientes abiertos (ADR-119). */
  tasks: PendingItem[];
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const perms = useMemo(() => new Set(permissions), [permissions]);
  const access = useMemo(() => {
    const a = spaceAccess(perms);
    // El administrador de sistema ve todos los menús (como antes en el ERP).
    const sys = perms.has("admin.users.manage");
    return { ...a, has: (p?: string | string[]) => sys || a.has(p) };
  }, [perms]);
  const current = activeSpace(pathname);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  // Historial dentro de la app: «Volver» regresa a donde venía la persona.
  useEffect(() => trackVisit(pathname), [pathname]);
  useEffect(() => setMobileMenu(false), [pathname]);

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(SIDEBAR_KEY) === "1");
    } catch {}
  }, []);
  function toggleSidebar() {
    setCollapsed((c) => {
      try {
        localStorage.setItem(SIDEBAR_KEY, c ? "0" : "1");
      } catch {}
      return !c;
    });
  }

  const rail = [
    ...SPACES.filter((s) => s.key === "inicio" || (s.key === "crm" ? access.crm : s.key === "whatsapp" ? access.whatsapp : s.key === "erp" ? access.erp : false)).map((s) => ({
      key: s.key,
      icon: s.icon,
      label: s.key === "inicio" ? t(locale, "home") : s.label,
      href: s.key === "inicio" ? "/" : s.key === "erp" ? "/erp" : (s.items.find((i) => i.ready && access.allowItem(i))?.href ?? "/"),
    })),
  ];
  const sectionTitle = current === "admin" ? t(locale, "admin") : current === "inicio" ? "" : ((locale === "en" ? SPACES.find((s) => s.key === current)?.titleEn : undefined) ?? SPACES.find((s) => s.key === current)?.title ?? "");
  const showSidebar = current !== "inicio";
  const dests = useMemo(() => destinations({ crm: access.crm, whatsapp: access.whatsapp, erp: access.erp, admin: access.admin }, access, locale), [access, locale]);

  return (
    <div className="flex h-dvh bg-(--surface-canvas)">
      {/* Riel de espacios: logo, espacios y la cuenta abajo */}
      <nav aria-label={locale === "en" ? "Spaces" : "Espacios"} className="hidden w-[92px] shrink-0 flex-col items-center gap-2 pb-5 pt-2 md:flex">
        <Link href="/" aria-label={t(locale, "home")} className="mb-6 flex h-12 items-center justify-center rounded-full px-1">
          <MayaLogo tone="dark" className="w-[56px]" />
        </Link>
        {rail.map((r) => (
          <RailItem key={r.key} icon={r.icon} label={r.label} href={r.href} active={current === r.key} />
        ))}
      </nav>

      {/* Columna de trabajo: barra superior (migas, búsqueda, avisos) y debajo el menú de la sección y la pantalla, alineados */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center gap-2.5 px-3 sm:px-5 md:pl-1 md:pr-4">
          {showSidebar && (
            <button type="button" onClick={() => setMobileMenu(true)} aria-label={t(locale, "menu")} className="flex size-9 shrink-0 items-center justify-center rounded-full bg-white text-(--ink) shadow-sm md:hidden">
              <Icon name="lists" className="size-[18px]" />
            </button>
          )}
          <Link href="/" aria-label={t(locale, "home")} className={cn("shrink-0 md:hidden", showSidebar && "hidden")}>
            <MayaLogo tone="dark" className="w-[76px]" />
          </Link>
          {showSidebar && collapsed && (
            <button type="button" onClick={toggleSidebar} aria-label={t(locale, "showMenu")} title={t(locale, "showMenu")} className="hidden size-9 shrink-0 items-center justify-center rounded-full bg-white text-(--ink-muted) shadow-sm hover:text-(--ink) md:flex">
              <Icon name="collapse" className="size-3.5 rotate-180" />
            </button>
          )}
          <div className="min-w-0 flex-1">
            <Suspense fallback={null}>
              <Breadcrumbs space={current} access={access} locale={locale} />
            </Suspense>
          </div>
          <button
            type="button"
            onClick={openSearch}
            className="hidden h-10 w-[320px] shrink items-center gap-2.5 rounded-full bg-white px-4 text-table text-(--ink-muted) shadow-sm transition-colors hover:text-(--ink) lg:flex"
          >
            <Icon name="search" className="size-4 shrink-0" />
            <span className="flex-1 truncate text-left">{t(locale, "searchPlaceholder")}</span>
            <kbd className="rounded-md bg-(--surface-subtle) px-1.5 text-xs">Ctrl K</kbd>
          </button>
          <button type="button" onClick={openSearch} aria-label={t(locale, "search")} className={cn(HEADER_BTN, "lg:hidden")}>
            <Icon name="search" className="size-[18px]" />
          </button>
          {user.id && <TasksButton initial={tasks} userId={user.id} />}
          <NotificationsBell items={notifications} names={names} userId={user.id} sound={sound} />
          {access.admin && (
            <Tooltip content={t(locale, "admin")} side="bottom">
              <Link href="/admin" aria-label={t(locale, "admin")} aria-current={current === "admin" ? "page" : undefined} className={cn(HEADER_BTN, current === "admin" && "bg-(--maya-neutral-black) !text-white hover:!text-white")}>
                <Icon name="admin" className="size-[18px]" />
              </Link>
            </Tooltip>
          )}
          <ProfileMenu user={user} locale={locale} />
        </header>

        <div className="flex min-h-0 flex-1 md:pb-3 md:pr-3">
          {/* Menú de la sección: panel blanco (se puede plegar) */}
          {showSidebar && (
            <div className="hidden shrink-0 md:block" style={{ width: collapsed ? 0 : 284, transition: `width ${SPRING.smooth.ms}ms ${SPRING.smooth.ease}` }}>
              <div
                className="h-full w-[272px] overflow-hidden rounded-[20px] border border-(--border-card) bg-white px-3 pt-5 shadow-sm"
                style={{ opacity: collapsed ? 0 : 1, transform: collapsed ? "translateX(-12px)" : "none", transition: `opacity 160ms ease, transform ${SPRING.smooth.ms}ms ${SPRING.smooth.ease}` }}
                aria-hidden={collapsed}
                inert={collapsed}
              >
                <Suspense fallback={null}>
                  <SectionNav space={current} access={access} locale={locale} title={sectionTitle} onCollapse={toggleSidebar} />
                </Suspense>
              </div>
            </div>
          )}

          <main className="mx-2 mb-2 min-w-0 flex-1 overflow-y-auto rounded-[20px] border border-(--border-card) bg-white shadow-sm md:m-0">
            <div className="mx-auto max-w-[1600px] px-4 pb-28 pt-6 sm:px-6 md:px-8 md:pb-10">{children}</div>
          </main>
        </div>
      </div>

      <CommandPalette destinations={dests} locale={locale} />
      <Drawer flush open={mobileMenu} onClose={() => setMobileMenu(false)} side="left" width="max-w-[300px]" label={sectionTitle || t(locale, "menu")}
        header={<div className="flex items-center justify-between px-4 pb-1 pt-4"><MayaLogo tone="dark" className="w-[70px]" /><button type="button" onClick={() => setMobileMenu(false)} aria-label={t(locale, "hideMenu")} className="flex size-8 items-center justify-center rounded-full text-(--ink-muted)"><Icon name="collapse" className="size-4" /></button></div>}>
        <div className="h-full bg-(--surface-canvas) px-3 pt-3">
          <Suspense fallback={null}>
            <SectionNav space={current} access={access} locale={locale} title={sectionTitle} onNavigate={() => setMobileMenu(false)} />
          </Suspense>
        </div>
      </Drawer>
      <MobileBar items={rail} current={current} locale={locale} />
    </div>
  );
}

function RailItem({ icon, label, href, active }: { icon: Parameters<typeof Icon>[0]["name"]; label: string; href: string; active: boolean }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn("group flex w-[76px] flex-col items-center gap-1.5 py-1.5 text-xs transition-colors", active ? "font-medium text-(--ink)" : "text-(--ink-muted) hover:text-(--ink)")}
    >
      <span
        className={cn("flex h-10 w-[52px] items-center justify-center rounded-[14px] transition-all duration-200", active ? "bg-(--maya-neutral-black) !text-white shadow-sm" : "group-hover:bg-white group-hover:shadow-sm")}
        style={{ transitionTimingFunction: SPRING.snappy.ease }}
      >
        <Icon name={icon} className="size-5" />
      </span>
      {label}
    </Link>
  );
}

function ProfileMenu({ user, locale }: { user: ShellUser; locale: Locale }) {
  const router = useRouter();
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const waitingFor = useRef<Locale | null>(null);
  // El idioma es de cada persona (ADR-079): se guarda en su perfil y en este navegador; detrás de la cortina se
  // pide al servidor la misma página ya traducida (sin recargar el navegador). A nadie más le cambia nada.
  const changeLanguage = async (next: Locale) => {
    if (next === locale || saving) return;
    setSaving(true);
    const [r] = await Promise.all([setLanguage(next), showLanguageCurtain(next)]);
    if (!r.ok) {
      hideLanguageCurtain();
      setSaving(false);
      return void toast.error(t(locale, "languageError"));
    }
    waitingFor.current = next;
    startRefresh(() => router.refresh());
  };
  // La página ya llegó traducida: se quita la cortina.
  useEffect(() => {
    if (waitingFor.current && !refreshing && locale === waitingFor.current) {
      waitingFor.current = null;
      setSaving(false);
      hideLanguageCurtain();
    }
  }, [locale, refreshing]);
  return (
    <Popover label={t(locale, "myAccount")} align="right" className="w-64" trigger={() => <span className="block rounded-full ring-2 ring-white shadow-sm"><Avatar name={user.name || user.email} size={38} /></span>}>
      {(close) => (
        <>
          <div className="flex items-center gap-3 px-2.5 pb-2 pt-1.5">
            <Avatar name={user.name || user.email} size={36} />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-(--ink)">{user.name || user.email}</p>
              <p className="truncate text-xs text-(--ink-muted)">{user.email}</p>
            </div>
          </div>
          {user.roles.length > 0 && <MenuLabel>{user.roles.join(" · ")}</MenuLabel>}
          <MenuSeparator />
          <MenuItem icon={<Icon name="user" className="size-4" />} onClick={() => router.push("/perfil")}>
            {t(locale, "myProfile")}
          </MenuItem>
          <MenuItem icon={<Icon name="key" className="size-4" />} onClick={() => router.push("/perfil#seguridad")}>
            {t(locale, "changePassword")}
          </MenuItem>
          <MenuSeparator />
          <MenuLabel>{t(locale, "language")}</MenuLabel>
          <div className="flex gap-1 px-2.5 pb-1.5">
            {LOCALES.map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => {
                  close();
                  void changeLanguage(l);
                }}
                disabled={saving}
                aria-pressed={l === locale}
                className={cn(
                  "flex-1 rounded-full px-3 py-1.5 text-xs font-medium transition-colors",
                  l === locale ? "bg-(--maya-neutral-black) !text-white" : "bg-(--surface-subtle) text-(--ink-muted) hover:text-(--ink)",
                )}
              >
                {LOCALE_NAME[l]}
              </button>
            ))}
          </div>
          <MenuSeparator />
          <form action="/auth/signout" method="post">
            <button type="submit" role="menuitem" className="relative flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-danger outline-none">
              <Icon name="logout" className="size-4" />
              {t(locale, "signOut")}
            </button>
          </form>
        </>
      )}
    </Popover>
  );
}

/** Celular: barra inferior con los espacios; el menú de la sección se abre con el botón de la barra superior. */
function MobileBar({ items, current, locale }: { items: { key: SpaceKey; icon: Parameters<typeof Icon>[0]["name"]; label: string; href: string }[]; current: SpaceKey; locale: Locale }) {
  return (
    <nav aria-label={locale === "en" ? "Spaces" : "Espacios"} className="fixed inset-x-3 bottom-3 z-50 flex h-16 items-center justify-around gap-1 rounded-3xl border border-(--border-card) bg-white/95 px-2 shadow-(--shadow-floating) backdrop-blur-md md:hidden">
      {items.map((s) => (
        <MobileLink key={s.key} href={s.href} active={current === s.key} icon={s.icon} label={s.label} />
      ))}
    </nav>
  );
}

function MobileLink({ href, active, icon, label }: { href: string; active: boolean; icon: Parameters<typeof Icon>[0]["name"]; label: string }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn("flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-2xl py-1.5 text-xs font-medium transition-colors", active ? "bg-(--maya-neutral-black) !text-white" : "text-(--ink-muted)")}
    >
      <Icon name={icon} className="size-[18px]" />
      <span className="max-w-full truncate">{label}</span>
    </Link>
  );
}
