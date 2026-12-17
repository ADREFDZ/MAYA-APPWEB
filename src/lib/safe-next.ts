/** Ruta de regreso segura: solo rutas propias ("/algo"), nunca otro sitio ("//x", "https://…") ni pantallas de acceso. */
export function safeNext(value: string | null | undefined, fallback = "/"): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  if (/^\/(login|verificar|auth)(\/|$|\?)/.test(value)) return fallback;
  return value;
}
