import { headers } from "next/headers";

/** Dirección pública de la app (para enlaces en correos y documentos). Usa NEXT_PUBLIC_APP_URL si existe. */
export async function appOrigin() {
  const fixed = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
  if (fixed) return fixed;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}
