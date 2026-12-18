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
import { LanguageCurtain } from "@/components/layout/language-curtain";
import { createClient } from "@/lib/supabase/server";
import { FirstLoginPassword } from "./perfil/first-login";
import type { NotificationSettings } from "@/lib/notifications/events";
import { redirect } from "next/navigation";
import { mustEnrollMfa, needsMfaCode } from "@/lib/mfa";
import { loadMyOpen } from "./pendientes/actions";

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const [user, deviceType, locale] = await Promise.all([getCurrentUser(), getDeviceType(), getLocale()]);
  // Verificación en dos pasos: primero el código; si aún no la tiene y ya dejó la contraseña temporal, activarla.
  if (needsMfaCode(user.mfa)) redirect("/verificar");
  if (mustEnrollMfa(user)) redirect("/seguridad/activar");

  const supabase = await createClient();
  const [{ data: notifications }, { data: people }, { data: soundSettings }, { data: mySound }, tasks] = await Promise.all([
    supabase
      .from("notifications")
      .select("id, kind, title, body, link, read_at, archived_at, created_at, actor_id, entity")
      .order("created_at", { ascending: false })
      .limit(100),
    supabase.rpc("crm_people"),
    supabase.from("notification_settings").select("event, email_enabled, sound"),
    supabase.from("profiles").select("notification_sound").eq("id", user.id).maybeSingle(),
    loadMyOpen().catch(() => []),
  ]);
  // Sin la migración de avisos (columnas aún no creadas) simplemente no suena.
  const sound = {
    on: (mySound as { notification_sound?: boolean } | null)?.notification_sound ?? true,
    settings: Object.fromEntries(((soundSettings ?? []) as { event: string; email_enabled: boolean; sound: NotificationSettings[string]["sound"] }[]).map((r) => [r.event, { email_enabled: r.email_enabled, sound: r.sound }])) as NotificationSettings,
  };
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
          sound={sound}
          tasks={tasks}
        >
          {/* Contraseña temporal: se recomienda cambiarla, pero se puede dejar para después. */}
          {user.mustChangePassword && <FirstLoginPassword name={user.fullName} />}
          {children}
        </AppShell>
      </div>

      {/* Selector de cuentas de prueba: solo desarrollo y solo si el servidor lo autoriza */}
      {canUseDevSwitcher(user) && <DevProfileSwitcher currentEmail={user.email} profiles={DEMO_PROFILES} />}
      <LanguageCurtain />
      </ConfirmProvider>
    </ToastProvider>
    </I18nProvider>
  );
}
