"use client";

/**
 * Historial de navegación dentro de la app (por pestaña del navegador). Sirve para que «Volver» regrese a la
 * pantalla de donde vino la persona, no a una ruta fija, y para que el menú del ERP marque la sección desde la
 * que entró (una misma pantalla, como Productos, vive en varias secciones de SPS).
 */
const STACK = "maya.nav.stack";
const SECTION = "maya.erp.section";

function read(): string[] {
  try {
    return JSON.parse(sessionStorage.getItem(STACK) ?? "[]") as string[];
  } catch {
    return [];
  }
}

/** Registra la pantalla actual (sin repetir; si es la anterior, fue un «atrás» y se quita la última). */
export function trackVisit(path: string) {
  try {
    const s = read();
    if (s[s.length - 1] === path) return;
    if (s[s.length - 2] === path) s.pop();
    else s.push(path);
    sessionStorage.setItem(STACK, JSON.stringify(s.slice(-40)));
  } catch {}
}

/** Pantalla anterior dentro de la app, o null si la persona llegó directo. */
export function previousPath(): string | null {
  const s = read();
  // Sin historial real en esta pestaña (p. ej. abierta en una nueva), no hay a dónde regresar.
  if (typeof window !== "undefined" && window.history.length <= 1) return null;
  return s.length > 1 ? s[s.length - 2] : null;
}

export function rememberSection(key: string) {
  try {
    sessionStorage.setItem(SECTION, key);
  } catch {}
}
export function rememberedSection(): string | null {
  try {
    return sessionStorage.getItem(SECTION);
  } catch {
    return null;
  }
}
