"use server";

import { createClient } from "@/lib/supabase/server";
import { EVENTS, SOUNDS, type SoundKey } from "@/lib/notifications/events";

/** Correo y sonido de un tipo de aviso. La base exige admin.users.manage. */
export async function saveNotificationSetting(event: string, email: boolean, sound: SoundKey): Promise<{ ok: true } | { ok: false; error: string }> {
  const def = EVENTS.find((e) => e.key === event);
  if (!def || !SOUNDS.includes(sound)) return { ok: false, error: "Aviso no válido." };
  const supabase = await createClient();
  // Los que aún no tienen correo disponible no se pueden prender todavía.
  const { error } = await supabase.rpc("admin_notification_setting", { p_event: event, p_email: def.email === "ahora" ? email : false, p_sound: sound });
  if (!error) return { ok: true };
  return { ok: false, error: error.code === "42501" ? "Solo administración configura los avisos." : "No se pudo guardar. Intenta de nuevo." };
}
