"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { canUseDevSwitcher, isDemoEmail } from "@/lib/dev-profiles";

/** Cambia a una cuenta de prueba. Todo se valida aquí, en el servidor. */
export async function switchDevProfile(email: string): Promise<{ error: string } | void> {
  const user = await getCurrentUser();
  if (!canUseDevSwitcher(user)) return { error: "No disponible." };
  if (!isDemoEmail(email)) return { error: "Solo se puede cambiar a cuentas de prueba." };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password: process.env.DEV_DEMO_PASSWORD as string,
  });
  if (error) return { error: "No se pudo entrar a la cuenta de prueba." };

  revalidatePath("/", "layout");
  redirect("/");
}

/** Volver a la cuenta real: se cierra la sesión de prueba y se entra con la contraseña propia. */
export async function leaveDevProfile(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
