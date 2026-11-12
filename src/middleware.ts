import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function middleware(request: NextRequest) {
  // 1. Detección de dispositivo mediante User-Agent
  const userAgent = request.headers.get("user-agent") || "";
  const isMobile =
    /android|iphone|ipad|ipod|blackberry|iemobile|opera mini/i.test(userAgent);
  const isTablet =
    /(ipad|tablet|(android(?!.*mobile))|(windows(?!.*phone)(.*touch))|kindle)/i.test(
      userAgent,
    );
  const deviceType = isTablet ? "tablet" : isMobile ? "mobile" : "desktop";

  // Inyectamos las cabeceras directamente en el request entrante
  request.headers.set("x-device-type", deviceType);
  request.headers.set("x-is-mobile", isMobile ? "true" : "false");

  // 2. Manejo de sesión Supabase
  const response = await updateSession(request);

  // 3. Pasamos las cabeceras a los Server Components y a la respuesta HTTP
  response.headers.set("x-device-type", deviceType);
  response.headers.set("x-is-mobile", isMobile ? "true" : "false");

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|webp)$).*)",
  ],
};
