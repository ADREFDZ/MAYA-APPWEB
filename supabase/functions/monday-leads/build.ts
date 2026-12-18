// Reglas puras para crear el lead en Monday (sin red): se prueban con Vitest. ADR-126.

/** Tablero «1. Leads» de MAYA en Monday y sus columnas (ids reales del tablero). */
export const MONDAY = {
  boardId: 7263709584,
  groupId: "group_mm8kxw5g", // 1. LEADS POR CONTACTAR
  col: {
    vendedor: "multiple_person_mknxacpy",
    estatus: "lead_status",
    origen: "color_mm6sh70j",
    comentarios: "long_text",
    proyecto: "text",
    empresa: "lead_company",
    contacto: "text_mm9dbj34",
    correo: "lead_email",
    telefono: "lead_phone",
    fechaAsignacion: "date_mm9dbf88",
  },
  estatus: "1. POR CONTACTAR",
  origen: "MAYA | WhatsApp Business",
} as const;

export type LeadInput = {
  displayName: string | null;
  location: string | null;
  phoneE164: string | null;
  profile: string | null;
  summary: string | null;
  notes: string | null;
  data: Record<string, unknown>;
  adHeadline: string | null;
  mondayUserId: number | null;
  today: string; // YYYY-MM-DD (hora de México)
};

const clean = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Nombre del elemento: como el lead del CRM («Nombre / Ubicación»). */
export function itemName(i: LeadInput): string {
  const name = clean(i.displayName) || clean(i.data.nombre) || "Prospecto WhatsApp";
  const loc = clean(i.location);
  return (loc ? `${name} / ${loc}` : name).slice(0, 255);
}

/** Texto de COMENTARIOS con todo lo que reunió el bot. */
export function comments(i: LeadInput): string {
  const lines = ["Llegó por WhatsApp (MAYA Systems)" + (clean(i.profile) ? ` · Perfil: ${clean(i.profile)}` : "")];
  if (clean(i.location)) lines.push(`Ubicación: ${clean(i.location)}`);
  if (clean(i.adHeadline)) lines.push(`Anuncio: ${clean(i.adHeadline)}`);
  const skip = new Set(["nombre", "perfil", "ubicacion", "correo", "empresa", "necesidad"]);
  for (const [k, v] of Object.entries(i.data)) {
    if (skip.has(k) || typeof v !== "string" || !v.trim()) continue;
    lines.push(`${k.charAt(0).toUpperCase()}${k.slice(1).replace(/_/g, " ")}: ${v.trim().slice(0, 300)}`);
  }
  if (clean(i.summary, 2000)) lines.push(`Resumen del asistente: ${clean(i.summary, 2000)}`);
  if (clean(i.notes, 1000)) lines.push(clean(i.notes, 1000));
  return lines.join("\n");
}

/** Valores de columnas en el formato de la API de Monday. */
export function columnValues(i: LeadInput): Record<string, unknown> {
  const c = MONDAY.col;
  const out: Record<string, unknown> = {
    [c.estatus]: { label: MONDAY.estatus },
    [c.origen]: { label: MONDAY.origen },
    [c.comentarios]: { text: comments(i) },
    [c.fechaAsignacion]: { date: i.today },
  };
  if (i.mondayUserId) out[c.vendedor] = { personsAndTeams: [{ id: i.mondayUserId, kind: "person" }] };
  const contacto = clean(i.data.nombre) || clean(i.displayName);
  if (contacto) out[c.contacto] = contacto;
  if (clean(i.data.empresa)) out[c.empresa] = clean(i.data.empresa);
  if (clean(i.data.necesidad)) out[c.proyecto] = clean(i.data.necesidad);
  const correo = clean(i.data.correo);
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) out[c.correo] = { email: correo, text: correo };
  const digits = (i.phoneE164 ?? "").replace(/\D/g, "");
  if (digits.length >= 10) out[c.telefono] = { phone: digits, countryShortName: digits.startsWith("52") ? "MX" : "" };
  return out;
}

/** Fecha de hoy en México (YYYY-MM-DD). */
export function todayMx(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
