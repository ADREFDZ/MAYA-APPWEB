"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { passwordFromFormData, profileFromFormData } from "@/lib/validation/profile";

export type ProfileFormState = { ok?: boolean; error?: string; fieldErrors?: Record<string, string[] | undefined> };

export async function updateProfile(_prev: ProfileFormState, formData: FormData): Promise<ProfileFormState> {
  const user = await getCurrentUser();
  const parsed = profileFromFormData(formData);
  if (!parsed.success) return { error: "Revisa los campos marcados.", fieldErrors: parsed.error.flatten().fieldErrors };

  const supabase = await createClient();
  const { error } = await supabase.rpc("update_my_profile", {
    p_full_name: parsed.data.full_name,
    p_phone_e164: parsed.data.phone_e164 ?? "",
    p_job_title: user.jobTitle, // el puesto no se edita aquí; se conserva
  });
  if (error) return { error: "No se pudo guardar. Intenta de nuevo." };
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function changePassword(_prev: ProfileFormState, formData: FormData): Promise<ProfileFormState> {
  const user = await getCurrentUser();
  const parsed = passwordFromFormData(formData, user.email);
  if (!parsed.success) return { error: "Revisa los campos marcados.", fieldErrors: parsed.error.flatten().fieldErrors };

  const supabase = await createClient();
  // Confirmar la contraseña actual antes de cambiarla.
  const { error: authError } = await supabase.auth.signInWithPassword({ email: user.email, password: parsed.data.current });
  if (authError) return { error: "La contraseña actual no es correcta.", fieldErrors: { current: ["La contraseña actual no es correcta"] } };

  const { error } = await supabase.auth.updateUser({ password: parsed.data.next });
  if (error) {
    return { error: error.message.toLowerCase().includes("weak") ? "Supabase considera débil la contraseña; prueba con una más larga." : "No se pudo cambiar la contraseña. Intenta de nuevo." };
  }
  await supabase.rpc("mark_password_changed");
  // Por seguridad, se cierran las sesiones abiertas en otros dispositivos.
  await supabase.auth.signOut({ scope: "others" });
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function signOutOtherSessions(_prev: ProfileFormState): Promise<ProfileFormState> {
  await getCurrentUser();
  const supabase = await createClient();
  const { error } = await supabase.auth.signOut({ scope: "others" });
  return error ? { error: "No se pudieron cerrar las otras sesiones. Intenta de nuevo." } : { ok: true };
}
