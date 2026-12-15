"use server";

import { createClient } from "@/lib/supabase/server";
import { EVENTS, SOUNDS, type SoundKey } from "@/lib/notifications/events";

/** Correo y sonido de un tipo de aviso. La base exige admin.users.manage. */
export async function saveNotificationSetting(event: string, email: boolean, sound: SoundKey): Promise<{ ok: true } | { ok: false; error: string }> {
  const def = EVENTS.find((e) => e.key === event);
  if (!def || !SOUNDS.includes(sound)) return { ok: false, error: "Aviso no válido." };
  const supabase = await createClient();
  // Los que aún no tienen correo disponible no se pueden prender todavía.
  const { error } = await supabase.rpc("admin_notification_setting", { p_event: event, p_email: def.email ? email : false, p_sound: sound });
  if (!error) return { ok: true };
  return { ok: false, error: error.code === "42501" ? "Solo administración configura los avisos." : "No se pudo guardar. Intenta de nuevo." };
}

/** «También avisar a» de un aviso (roles y personas). La base valida permisos y datos. */
export async function saveRecipients(event: string, roles: string[], users: string[]): Promise<{ ok: true } | { ok: false; error: string }> {
  const def = EVENTS.find((e) => e.key === event);
  if (!def?.recipients) return { ok: false, error: "Aviso no válido." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_notification_recipients_save", { p_event: event, p_roles: roles.slice(0, 30), p_users: users.slice(0, 30) });
  if (!error) return { ok: true };
  if (error.code === "42501") return { ok: false, error: "Solo administración configura los avisos." };
  if (error.code === "22023") return { ok: false, error: error.message };
  return { ok: false, error: "No se pudo guardar. Intenta de nuevo." };
}

/** Manda un correo de prueba a quien lo pide (solo administración), para comprobar la conexión con Gmail. */
export async function sendTestEmail(): Promise<{ ok: true; to: string } | { ok: false; error: string }> {
  const supabase = await createClient();
  const { data, error } = await supabase.functions.invoke("enviar-avisos", { body: { action: "test" } });
  if (!error) return { ok: true, to: String((data as { to?: string })?.to ?? "") };
  const ctx = (error as { context?: Response }).context;
  try {
    const j = ctx ? await ctx.json() : null;
    if (j?.error) return { ok: false, error: String(j.error) };
  } catch {
    // mensaje general
  }
  return { ok: false, error: "No se pudo contactar el servicio de correos. ¿Ya está publicada la función enviar-avisos?" };
}
