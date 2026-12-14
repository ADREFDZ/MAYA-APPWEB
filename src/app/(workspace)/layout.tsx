import { ToastProvider } from "@/components/ui/toast";
import { ConfirmProvider } from "@/components/ui/confirm";
import { AppShell } from "@/components/layout/app-shell";
import { DevProfileSwitcher } from "@/components/layout/dev-profile-switcher";
import type { NotificationItem } from "@/components/layout/notifications-bell";
import { DEMO_PROFILES, canUseDevSwitcher } from "@/lib/dev-profiles";
import { getCurrentUser } from "@/lib/session";
import { getDeviceType } from "@/lib/device";
import { getLocale } from "@/lib/i18n/server";
import { I18nProvider } from "@/lib/i18n/client";
import { CURTAIN_COOKIE, asLocale } from "@/lib/i18n";
import { cookies } from "next/headers";
import { LanguageCurtain } from "@/components/layout/language-curtain";
import { createClient } from "@/lib/supabase/server";
import { FirstLoginPassword } from "./perfil/first-login";

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const [user, deviceType, locale, jar] = await Promise.all([getCurrentUser(), getDeviceType(), getLocale(), cookies()]);
  // Llegando de un cambio de idioma: la cortina se dibuja ya cerrada y se levanta en el navegador.
  const arriving = jar.get(CURTAIN_COOKIE)?.value ? asLocale(jar.get(CURTAIN_COOKIE)?.value) : null;

  const supabase = await createClient();
  const [{ data: notifications }, { data: people }] = await Promise.all([
    supabase
      .from("notifications")
      .select("id, kind, title, body, link, read_at, archived_at, created_at, actor_id, entity")
      .order("created_at", { ascending: false })
      .limit(100),
    supabase.rpc("crm_people"),
  ]);
  const peopleNames: Record<string, string> = Object.fromEntries(
    ((people ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name]),
  );

  return (
    <I18nProvider locale={locale}>
    <ToastProvider>
      <ConfirmProvider>
      <div data-device={deviceType}>
        <AppShell
          user={{ id: user.id, name: user.fullName, email: user.email, roles: user.roles.map((r: { name: string }) => r.name) }}
          locale={locale}
          permissions={Array.from(user.permissions)}
          notifications={(notifications ?? []) as NotificationItem[]}
          names={peopleNames}
        >
          {/* Contraseña temporal: se recomienda cambiarla, pero se puede dejar para después. */}
          {user.mustChangePassword && <FirstLoginPassword name={user.fullName} />}
          {children}
        </AppShell>
      </div>

      {/* Selector de cuentas de prueba: solo desarrollo y solo si el servidor lo autoriza */}
      {canUseDevSwitcher(user) && <DevProfileSwitcher currentEmail={user.email} profiles={DEMO_PROFILES} />}
      <LanguageCurtain arriving={arriving} />
      </ConfirmProvider>
    </ToastProvider>
    </I18nProvider>
  );
}
