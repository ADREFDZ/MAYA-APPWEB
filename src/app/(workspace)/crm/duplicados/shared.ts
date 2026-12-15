/** Unir duplicados: qué se muestra y qué se puede elegir de cada tipo. */
export type DupKind = "cuenta" | "contacto" | "lead";
export const DUP_KINDS: { key: DupKind; label: string }[] = [
  { key: "cuenta", label: "Cuentas" },
  { key: "contacto", label: "Contactos" },
  { key: "lead", label: "Leads" },
];

/** Campo comparable: `choose` = se puede elegir el valor de otro registro al unir. */
export type DupField = { key: string; label: string; choose: boolean };
export const DUP_FIELDS: Record<DupKind, DupField[]> = {
  cuenta: [
    { key: "code", label: "Folio", choose: false },
    { key: "legal_name", label: "Razón social", choose: true },
    { key: "trade_name", label: "Nombre comercial", choose: true },
    { key: "rfc", label: "RFC", choose: true },
    { key: "email", label: "Correo", choose: true },
    { key: "phone_e164", label: "Teléfono", choose: true },
    { key: "mobile", label: "Celular", choose: true },
    { key: "owner_id", label: "Responsable", choose: true },
    { key: "created_at", label: "Creada", choose: false },
  ],
  contacto: [
    { key: "account_id", label: "Cuenta", choose: true },
    { key: "first_name", label: "Nombre", choose: true },
    { key: "last_name", label: "Apellidos", choose: true },
    { key: "job_title", label: "Puesto", choose: true },
    { key: "email", label: "Correo", choose: true },
    { key: "phone_e164", label: "Teléfono", choose: true },
    { key: "whatsapp_e164", label: "WhatsApp", choose: true },
    { key: "created_at", label: "Creado", choose: false },
  ],
  lead: [
    { key: "code", label: "Folio", choose: false },
    { key: "name", label: "Nombre", choose: true },
    { key: "stage", label: "Etapa", choose: false },
    { key: "whatsapp_e164", label: "WhatsApp", choose: true },
    { key: "email", label: "Correo", choose: true },
    { key: "company", label: "Empresa", choose: true },
    { key: "contact_name", label: "Contacto", choose: true },
    { key: "location", label: "Ubicación", choose: true },
    { key: "owner_id", label: "Responsable", choose: true },
    { key: "created_at", label: "Creado", choose: false },
  ],
};
export const DUP_SELECT: Record<DupKind, { table: "accounts" | "contacts" | "leads"; select: string }> = {
  cuenta: { table: "accounts", select: "id, code, legal_name, trade_name, rfc, email, phone_e164, mobile, owner_id, created_at" },
  contacto: { table: "contacts", select: "id, account_id, first_name, last_name, job_title, email, phone_e164, whatsapp_e164, created_at" },
  lead: { table: "leads", select: "id, code, name, stage, whatsapp_e164, email, company, contact_name, location, owner_id, created_at" },
};
export const MATCH_LABEL: Record<string, string> = { whatsapp: "Mismo WhatsApp", correo: "Mismo correo", rfc: "Mismo RFC", "teléfono": "Mismo teléfono", nombre: "Mismo nombre" };

export type DupRecord = Record<string, string | null> & { id: string };
export type DupGroup = { match_by: string; match_value: string; ids: string[] };

/** Dónde se abre cada registro. */
export function recordHref(kind: DupKind, r: DupRecord): string {
  if (kind === "lead") return `/crm/leads?lead=${r.id}`;
  if (kind === "cuenta") return `/crm/cuentas/${r.id}`;
  return r.account_id ? `/crm/cuentas/${r.account_id}` : "/crm/cuentas";
}

/**
 * Valores que se mandan al unir: por cada campo elegible, el valor del registro elegido para ese campo
 * (o del principal si no se eligió otro). Solo se mandan los que cambian respecto al principal.
 */
export function mergeValues(kind: DupKind, keep: DupRecord, records: DupRecord[], picks: Record<string, string>): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const f of DUP_FIELDS[kind]) {
    if (!f.choose) continue;
    const from = records.find((r) => r.id === picks[f.key]) ?? keep;
    const v = from[f.key] ?? null;
    if (v !== (keep[f.key] ?? null)) out[f.key] = v;
  }
  return out;
}
