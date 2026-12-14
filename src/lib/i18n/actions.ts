"use server";

import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { LANG_COOKIE, LOCALES, type Locale } from "./index";

/**
 * Cambia el idioma solo para la persona que lo pide (ADR-079): lo guarda en su perfil, para que le siga en
 * cualquier computadora, y en la cookie de este navegador (sirve también en la pantalla de inicio de sesión).
 * La pantalla se vuelve a cargar después; no se redibuja nada en el servidor para los demás.
 */
export async function setLanguage(locale: Locale): Promise<{ ok: boolean }> {
  if (!(LOCALES as readonly string[]).includes(locale)) return { ok: false };
  (await cookies()).set(LANG_COOKIE, locale, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) return { ok: true };
  const { error } = await supabase.rpc("set_my_language", { p_language: locale });
  return { ok: !error };
}
