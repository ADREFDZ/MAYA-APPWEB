"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createClient as createPlainClient } from "@supabase/supabase-js";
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
  // 1) Contraseña actual: se comprueba con un cliente aparte para no reemplazar la sesión (que ya está verificada).
  const check = createPlainClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error: authError } = await check.auth.signInWithPassword({ email: user.email, password: parsed.data.current });
  if (authError) return { error: "La contraseña actual no es correcta.", fieldErrors: { current: ["La contraseña actual no es correcta"] } };
  await check.auth.signOut({ scope: "local" });

  // 2) Con verificación en dos pasos: el código de la app en este momento.
  const { data: factors } = await supabase.auth.mfa.listFactors();
  const factor = factors?.totp.find((f) => f.status === "verified");
  if (factor) {
    const code = String(formData.get("code") ?? "");
    if (!/^\d{6}$/.test(code)) return { error: "Escribe el código de 6 dígitos de tu app.", fieldErrors: { code: ["Escribe el código de tu app"] } };
    const { error: mfaError } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
    if (mfaError) return { error: "Código incorrecto o vencido. Escribe el que aparece ahora en tu app.", fieldErrors: { code: ["Código incorrecto"] } };
  }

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

/** Prender o apagar el sonido de mis avisos. */
export async function setMySound(on: boolean): Promise<{ ok: true } | { ok: false; error: string }> {
  await getCurrentUser();
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_my_notification_sound", { p_on: Boolean(on) });
  return error ? { ok: false, error: "No se pudo guardar. Intenta de nuevo." } : { ok: true };
}
