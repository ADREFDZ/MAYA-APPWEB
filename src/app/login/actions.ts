"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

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
    redirect("/login?error=" + encodeURIComponent("Revisa el correo y la contraseña"));
  }
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) {
    redirect("/login?error=" + encodeURIComponent("Correo o contraseña incorrectos"));
  }
  redirect("/");
}
