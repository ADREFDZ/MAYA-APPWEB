"use server";

import { createClient } from "@/lib/supabase/server";

/** Quita los dispositivos de verificación de un usuario (la base exige admin.users.manage y registra el cambio). */
export async function resetMfa(userId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!/^[0-9a-f-]{36}$/.test(userId)) return { ok: false, error: "Usuario no válido." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_reset_mfa", { p_user: userId });
  if (!error) return { ok: true };
  if (error.code === "42501") return { ok: false, error: "Solo administración puede restablecer la verificación." };
  if (error.code === "22023") return { ok: false, error: "No puedes restablecer tu propia verificación; pide a otro administrador." };
  return { ok: false, error: "No se pudo restablecer. Intenta de nuevo." };
}
