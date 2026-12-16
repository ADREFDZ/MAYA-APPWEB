/**
 * Presentación de leads y deals en el tablero (rediseño del CRM, ADR-085). Funciones puras, con pruebas.
 */

type Rec = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/**
 * Nombre en dos líneas. Si el lead tiene Contacto, Empresa o Proyecto capturados, se usan. Si no, se lee el nombre
 * con el formato de Monday «Empresa / Persona / Proyecto» (o «Persona / Proyecto»). Solo cambia cómo se ve: el
 * nombre guardado no se toca.
 */
export function leadTitle(row: Rec): { title: string; sub: string } {
  const name = str(row.name);
  const parts = name.split(/\s*\/\s*/).map((p) => p.trim()).filter(Boolean);
  let person = str(row.contact_name);
  let company = str(row.company);
  let project = str(row.project);
  if (!person && !company && !project) {
    if (parts.length >= 3) [company, person, project] = [parts[0], parts[1], parts.slice(2).join(" / ")];
    else if (parts.length === 2) [person, project] = [parts[0], parts[1]];
  }
  if (!person) person = name || "—";
  // «Hugo / Hugo Ortiz / …»: la empresa repite el nombre de la persona.
  if (company && person.toLowerCase().startsWith(company.toLowerCase())) company = "";
  return { title: person, sub: [company, project].filter(Boolean).join(" · ") };
}

export type FollowBucket = "vencido" | "hoy" | "semana" | "despues" | "sin_fecha";

/** Urgencia del próximo seguimiento contra hoy (fechas «AAAA-MM-DD» en hora de México). */
export function followBucket(nextFollowUp: unknown, today: string): FollowBucket {
  const d = str(nextFollowUp).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return "sin_fecha";
  if (d < today) return "vencido";
  if (d === today) return "hoy";
  return d <= addDays(today, 7) ? "semana" : "despues";
}

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

/** Días completos entre una fecha y hoy (0 si no hay fecha). */
export function daysBetween(from: string, to: string): number {
  const a = Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10));
  const b = Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10));
  return Math.max(0, Math.round((b - a) / 86400000));
}

/** Un deal abierto se considera estancado después de estos días en la misma etapa (aviso visual, no regla). */
export const STALE_DAYS = 10;

/** Tope de ancho de una columna (el mismo de su clase w-N): un texto largo ya no la estira. */
export function colMax(width?: string): { maxWidth: string } | undefined {
  const n = Number(/^w-(\d+)$/.exec(width ?? "")?.[1]);
  return n ? { maxWidth: `${n / 4}rem` } : undefined;
}
