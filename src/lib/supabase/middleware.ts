import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// /estilos (guía visual) solo es pública fuera de producción.
/** Pantallas que se pueden abrir antes de escribir el código de verificación. */
const MFA_FREE_PATHS = ["/verificar", "/seguridad/activar", "/auth/signout"];
const PUBLIC_PATHS = ["/login", "/firma/", "/auth/confirmar", ...(process.env.NODE_ENV === "production" ? [] : ["/estilos"])];

/**
 * Refresca la sesión en cada petición y envía al login a quien no la tenga.
 * Usa `getClaims` (valida la firma del token localmente con llaves asimétricas) en lugar de `getUser`,
 * que hacía un viaje al servidor de Auth en CADA navegación.
 */
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    },
  );

  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);

  const path = request.nextUrl.pathname;
  const isPublic = PUBLIC_PATHS.some((p) => path.startsWith(p));
  if (!signedIn && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }
  // Verificación en dos pasos: con dispositivo activado, nada funciona hasta escribir el código (la base también lo exige).
  if (signedIn && !isPublic && !MFA_FREE_PATHS.some((p) => path.startsWith(p))) {
    // El nivel actual viene en el token validado; solo si no es aal2 se pregunta a la base si hay dispositivo.
    const current = (data?.claims as { aal?: string } | undefined)?.aal;
    const next = current === "aal2" ? "aal2" : (await supabase.rpc("my_mfa_next_level")).data;
    if (next === "aal2" && current !== "aal2") {
      const url = request.nextUrl.clone();
      url.pathname = "/verificar";
      // Al verificar, regresa a la pantalla que se pidió (solo rutas propias).
      url.search = path !== "/" ? `?next=${encodeURIComponent(path)}` : "";
      const redirect = NextResponse.redirect(url);
      // Conserva la sesión renovada en esta misma petición.
      response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
      return redirect;
    }
  }
  return response;
}
