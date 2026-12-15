import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { ADMIN } from "@/lib/i18n/phrases/admin";
import type { SoundKey } from "@/lib/notifications/events";
import { NotificationsAdmin, type RecipientsData } from "./notifications-admin";
import { EmailLog, type EmailLogRow } from "./email-log";
import { LiveRefresh } from "@/components/realtime/live-refresh";

export async function generateMetadata() {
  return { title: (await getTr(ADMIN))("Avisos") };
}

/** Avisos: qué se manda por correo y qué sonido tiene cada tipo en la app (solo administración). */
export default async function AvisosPage() {
  const user = await getCurrentUser();
  if (!user.permissions.has("admin.users.manage")) redirect("/admin");
  const tr = await getTr(ADMIN);
  const supabase = await createClient();
  const [{ data }, { data: log }, { data: recipients }] = await Promise.all([
    supabase.from("notification_settings").select("event, email_enabled, sound"),
    supabase.rpc("admin_email_log", { p_limit: 50 }),
    supabase.rpc("admin_notification_recipients"),
  ]);
  return (
    <div className="space-y-6">
      <LiveRefresh topics={[`user:${user.id}:notifications`, "admin:avisos:all"]} delay={4000} />
      <PageHeader
        eyebrow={tr("Administración")}
        title={tr("Avisos")}
        description={tr("Todos llegan a la campanita. Decide a quién le llega cada uno, si también va por correo y con qué sonido.")}
      />
      <NotificationsAdmin initial={(data ?? []) as { event: string; email_enabled: boolean; sound: SoundKey }[]} recipients={(recipients as RecipientsData | null) ?? null} />
      <EmailLog rows={(log ?? []) as EmailLogRow[]} />
    </div>
  );
}
