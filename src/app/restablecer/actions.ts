"use server";

import { createClient } from "@/lib/supabase/server";
import { resetPasswordFromFormData } from "@/lib/validation/profile";
import type { ProfileFormState } from "@/app/(workspace)/perfil/actions";

/** Minutos que dura el permiso para poner una contraseña nueva después de abrir el enlace del correo. */
const RECOVERY_MINUTES = 30;

type Amr = { method?: string; timestamp?: number }[];

/** ¿La sesión viene del enlace de recuperación (y es reciente)? Solo así se permite cambiarla sin la actual. */
export async function recoveryAllowed(): Promise<{ email: string } | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims as { email?: string; amr?: Amr } | undefined;
  const entry = claims?.amr?.find((a) => a.method === "recovery");
  if (!claims?.email || !entry?.timestamp) return null;
  return Date.now() / 1000 - entry.timestamp <= RECOVERY_MINUTES * 60 ? { email: claims.email } : null;
}

export async function resetPassword(_prev: ProfileFormState, formData: FormData): Promise<ProfileFormState> {
  const allowed = await recoveryAllowed();
  if (!allowed) return { error: "El enlace venció. Pide uno nuevo desde «¿Olvidaste tu contraseña?»." };
  const parsed = resetPasswordFromFormData(formData, allowed.email);
  if (!parsed.success) return { error: "Revisa los campos marcados.", fieldErrors: parsed.error.flatten().fieldErrors };

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: parsed.data.next });
  if (error) {
    const msg = error.message.toLowerCase();
    if (msg.includes("same") || msg.includes("different")) return { error: "Debe ser distinta de la anterior.", fieldErrors: { next: ["Debe ser distinta de la anterior"] } };
    return { error: msg.includes("weak") ? "Supabase considera débil la contraseña; prueba con una más larga." : "No se pudo guardar la contraseña. Intenta de nuevo." };
  }
  await supabase.rpc("mark_password_changed");
  // Por seguridad, se cierran las sesiones abiertas en otros dispositivos.
  await supabase.auth.signOut({ scope: "others" });
  return { ok: true };
}
