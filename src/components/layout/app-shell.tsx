"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { findScreen } from "@/config/erp-screens";
import { trackVisit } from "@/lib/nav-history";
import { Suspense, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { MayaLogo, Tooltip, cn } from "@/components/ui";
import { Popover, MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/menu";
import { Avatar } from "@/components/ui/display";
import { SPACES, activeSpace, spaceAccess, type Space, type SpaceKey } from "@/config/navigation";
import { SPRING } from "@/lib/motion";
import { Icon } from "./icons";
import { LOCALES, LOCALE_NAME, t, type Locale } from "@/lib/i18n";
import { setLanguage } from "@/lib/i18n/actions";
import { hideLanguageCurtain, showLanguageCurtain } from "./language-curtain";
import { useToast } from "@/components/ui/toast";
import { ErpSidebar, ErpTopMenu, SpaceSidebar } from "./nav-links";
import { NotificationsBell, type NotificationItem } from "./notifications-bell";
import type { NotificationSettings } from "@/lib/notifications/events";

export type ShellUser = { id?: string; name: string; email: string; roles: string[] };

const SIDEBAR_KEY = "maya.sidebar.collapsed";

/**
 * Estructura de la app (distribución tipo Monday, colores MAYA):
 * barra superior · riel de espacios (Inicio, CRM, ERP, Administración) · menú del espacio plegable · área de trabajo.
 * Cada persona solo ve los espacios y páginas de sus permisos.
 */
export function AppShell({
  user,
  locale,
  permissions,
  notifications,
  names,
  sound,
  children,
}: {
  user: ShellUser;
  locale: Locale;
  permissions: string[];
  notifications: NotificationItem[];
  names: Record<string, string>;
  /** Sonido de avisos (ver NotificationsBell). */
  sound?: { on: boolean; settings: NotificationSettings };
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const perms = useMemo(() => new Set(permissions), [permissions]);
  const access = useMemo(() => spaceAccess(perms), [perms]);
  const current = activeSpace(pathname);
  const [collapsed, setCollapsed] = useState(false);
  // Historial dentro de la app: «Volver» regresa a donde venía la persona.
  useEffect(() => trackVisit(pathname), [pathname]);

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

  const spaces = SPACES.filter((s) => s.key === "inicio" || (s.key === "crm" ? access.crm : s.key === "whatsapp" ? access.whatsapp : s.key === "erp" ? access.erp : false));
  const space = SPACES.find((s) => s.key === current);
  // En el ERP el menú lateral solo aparece en pantallas con pestañas (Productos, Inventario…), con esas pestañas.
  const screen = current === "erp" ? findScreen(pathname) : undefined;
  const showSidebar = current === "erp" ? Boolean(screen) : Boolean(space && space.items.length);
  const firstHref = (s: Space) => (s.key === "inicio" ? "/" : (s.items.find((i) => i.ready && access.allowItem(i))?.href ?? s.items[0]?.href ?? "/"));

  return (
    <div className="flex h-dvh flex-col bg-(--surface-canvas)">
      {/* Barra superior */}
      <header className="flex h-14 shrink-0 items-center gap-3 px-3 sm:px-4">
        <Link href="/" aria-label="Inicio" className="flex items-center gap-3 rounded-full px-1 py-1">
          <MayaLogo tone="dark" className="w-[84px]" />
        </Link>
        {current === "erp" && <ErpTopMenu locale={locale} />}
        <div className="ml-auto flex items-center gap-1">
          <NotificationsBell items={notifications} names={names} userId={user.id} sound={sound} />
          {access.admin && (
            <Tooltip content={t(locale, "admin")} side="bottom">
              <Link
                href="/admin"
                aria-label={t(locale, "admin")}
                aria-current={current === "admin" ? "page" : undefined}
                className={cn(
                  "flex size-9 items-center justify-center rounded-full transition-colors",
                  current === "admin" ? "bg-white text-(--ink) shadow-sm" : "text-(--ink-muted) hover:bg-white hover:text-(--ink)",
                )}
              >
                <Icon name="admin" />
              </Link>
            </Tooltip>
          )}
          <span className="mx-1.5 h-6 w-px bg-(--border-card)" aria-hidden />
          <ProfileMenu user={user} locale={locale} />
        </div>
      </header>

      <div className="flex min-h-0 flex-1 gap-2 px-2 pb-2 md:pl-0">
        {/* Riel de espacios */}
        <nav aria-label="Espacios" className="hidden w-[72px] shrink-0 flex-col items-center gap-1 pt-1 md:flex">
          {spaces.map((s) => (
            <RailItem key={s.key} space={s} label={s.key === "inicio" ? t(locale, "home") : s.label} href={firstHref(s)} active={current === s.key} />
          ))}
        </nav>

        {/* Menú del espacio */}
        {showSidebar && space && (
          <div
            className="relative hidden shrink-0 md:block"
            style={{ width: collapsed ? 0 : 240, transition: `width ${SPRING.smooth.ms}ms ${SPRING.smooth.ease}` }}
          >
            <div
              className="h-full w-60 overflow-hidden rounded-2xl border border-(--border-card) bg-white shadow-sm"
              style={{ opacity: collapsed ? 0 : 1, transform: collapsed ? "translateX(-12px)" : "none", transition: `opacity 160ms ease, transform ${SPRING.smooth.ms}ms ${SPRING.smooth.ease}` }}
              aria-hidden={collapsed}
              inert={collapsed}
            >
              {current === "erp" && screen ? (
                <Suspense fallback={null}>
                  <ErpSidebar screen={screen} locale={locale} can={(p) => permissions.includes("admin.users.manage") || access.has(p)} onCollapse={toggleSidebar} />
                </Suspense>
              ) : (
                <SpaceSidebar space={space} locale={locale} allowItem={access.allowItem} onCollapse={toggleSidebar} />
              )}
            </div>
            {collapsed && (
              <button
                type="button"
                onClick={toggleSidebar}
                aria-label={t(locale, "showMenu")}
                className="absolute left-0 top-4 z-10 flex size-7 -translate-x-1/2 items-center justify-center rounded-full border border-(--border-card) bg-white text-(--ink-muted) shadow-sm hover:text-(--ink)"
              >
                <Icon name="collapse" className="size-3.5 rotate-180" />
              </button>
            )}
          </div>
        )}

        {/* Área de trabajo */}
        <main className="min-w-0 flex-1 overflow-y-auto rounded-2xl border border-(--border-card) bg-white shadow-sm">
          <div className="mx-auto max-w-[1600px] px-4 pb-28 pt-5 sm:px-6 md:pb-8">{children}</div>
        </main>
      </div>

      <MobileBar spaces={spaces} space={space} current={current} locale={locale} allowItem={access.allowItem} />
    </div>
  );
}

function RailItem({ space, label, href, active }: { space: Space; label: string; href: string; active: boolean }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group flex w-16 flex-col items-center gap-1 rounded-2xl py-2 text-[10px] font-medium transition-colors",
        active ? "text-(--ink)" : "text-(--ink-muted) hover:text-(--ink)",
      )}
    >
      <span
        className={cn(
          "flex size-10 items-center justify-center rounded-xl transition-all duration-200",
          active ? "bg-(--maya-neutral-black) !text-white shadow-sm" : "group-hover:bg-white group-hover:shadow-sm",
        )}
        style={{ transitionTimingFunction: SPRING.snappy.ease }}
      >
        <Icon name={space.icon} />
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
    <Popover label={t(locale, "myAccount")} align="right" className="w-64" trigger={() => <Avatar name={user.name || user.email} size={34} />}>
      {(close) => (
        <>
          <div className="flex items-center gap-3 px-2.5 pb-2 pt-1.5">
            <Avatar name={user.name || user.email} size={36} />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-(--ink)">{user.name || user.email}</p>
              <p className="truncate text-[11px] text-(--ink-muted)">{user.email}</p>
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

/** Celular: barra inferior con las páginas del espacio actual y un selector de espacio. */
function MobileBar({ spaces, space, current, locale, allowItem }: { spaces: Space[]; space?: Space; current: SpaceKey; locale: Locale; allowItem: (i: Space["items"][number]) => boolean }) {
  const en = locale === "en";
  const pathname = usePathname();
  const items = (space?.items ?? []).filter((i) => i.ready && allowItem(i)).slice(0, 4);
  return (
    <nav aria-label={en ? "Navigation" : "Navegación"} className="fixed inset-x-3 bottom-3 z-50 flex h-16 items-center justify-around gap-1 rounded-3xl border border-(--border-card) bg-white/95 px-2 shadow-(--shadow-floating) backdrop-blur-md md:hidden">
      {items.length === 0
        ? spaces.map((s) => (
            <MobileLink key={s.key} href={s.key === "inicio" ? "/" : (s.items.find((i) => i.ready)?.href ?? "/")} active={current === s.key} icon={s.icon} label={s.key === "inicio" ? t(locale, "home") : s.label} />
          ))
        : [
            <MobileLink key="inicio" href="/" active={false} icon="home" label={t(locale, "home")} />,
            ...items.map((i) => <MobileLink key={i.href} href={i.href} active={pathname.startsWith(i.href)} icon={i.icon ?? "leads"} label={en ? (i.labelEn ?? i.mobileLabel ?? i.label) : (i.mobileLabel ?? i.label)} />),
          ]}
    </nav>
  );
}

function MobileLink({ href, active, icon, label }: { href: string; active: boolean; icon: Parameters<typeof Icon>[0]["name"]; label: string }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn("flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-2xl py-1.5 text-[10px] font-medium transition-colors", active ? "bg-(--maya-neutral-black) !text-white" : "text-(--ink-muted)")}
    >
      <Icon name={icon} className="size-[18px]" />
      <span className="max-w-full truncate">{label}</span>
    </Link>
  );
}
