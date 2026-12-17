import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

/** A dónde puede llevar el enlace del correo. Solo rutas propias conocidas (nunca a otro sitio). */
const ALLOWED_NEXT = ["/restablecer"];

/**
 * Enlace del correo de Supabase (restablecer contraseña). Acepta los dos formatos:
 * - `token_hash` + `type` (plantilla de correo recomendada; funciona aunque se abra en otro dispositivo);
 * - `code` (formato por defecto; solo funciona en el mismo navegador donde se pidió).
 */
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;
  const code = url.searchParams.get("code");
  const wanted = url.searchParams.get("next") ?? "/restablecer";
  const next = ALLOWED_NEXT.includes(wanted) ? wanted : "/restablecer";

  const supabase = await createClient();
  let ok = false;
  if (tokenHash && type === "recovery") {
    ok = !(await supabase.auth.verifyOtp({ token_hash: tokenHash, type })).error;
  } else if (code) {
    ok = !(await supabase.auth.exchangeCodeForSession(code)).error;
  }
  if (!ok) return NextResponse.redirect(new URL("/login/recuperar?vencido=1", request.url), { status: 303 });
  return NextResponse.redirect(new URL(next, request.url), { status: 303 });
}
