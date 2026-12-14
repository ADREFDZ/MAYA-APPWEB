import type { DuplicateHit } from "./duplicates";

/** A dónde lleva cada coincidencia (los contactos abren su cuenta). */
export function duplicateHref(h: DuplicateHit): string | null {
  if (!h.can_open) return null;
  if (h.kind === "lead") return `/crm/leads?lead=${h.id}`;
  if (h.kind === "cuenta") return `/crm/cuentas/${h.id}`;
  return h.account_id ? `/crm/cuentas/${h.account_id}` : null;
}

export const DUPLICATE_KIND_LABEL: Record<DuplicateHit["kind"], string> = { lead: "Lead", cuenta: "Cuenta", contacto: "Contacto" };
export const DUPLICATE_MATCH_LABEL: Record<DuplicateHit["matched_by"], string> = { whatsapp: "mismo WhatsApp", correo: "mismo correo", rfc: "mismo RFC", "teléfono": "mismo teléfono" };
