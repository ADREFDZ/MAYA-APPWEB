"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { appOrigin } from "@/lib/app-origin";

const credentials = z.object({
  email: z.string().trim().toLowerCase().email(),
  // Al entrar solo se exige que no venga vacía; las reglas de longitud aplican al crear o cambiar la contraseña.
  password: z.string().min(1).max(200),
});

export async function signIn(formData: FormData) {
  const parsed = credentials.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) {
    redirect("/login?error=formato");
  }
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) {
    redirect("/login?error=credenciales");
  }
  redirect("/");
}

/**
 * «¿Olvidaste tu contraseña?»: pide a Supabase el correo con el enlace para restablecerla.
 * Siempre responde lo mismo (exista o no la cuenta) para no revelar qué correos están registrados.
 */
export async function requestPasswordReset(formData: FormData) {
  const email = z.string().trim().toLowerCase().email().safeParse(formData.get("email"));
  if (!email.success) {
    redirect("/login/recuperar?error=correo");
  }
  const supabase = await createClient();
  const redirectTo = `${await appOrigin()}/auth/confirmar?next=/restablecer`;
  const { error } = await supabase.auth.resetPasswordForEmail(email.data, { redirectTo });
  // Solo el límite de envíos se avisa: cualquier otro resultado se responde igual.
  if (error && error.status === 429) {
    redirect("/login/recuperar?error=limite");
  }
  redirect("/login/recuperar?enviado=1");
}
