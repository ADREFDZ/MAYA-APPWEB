/** Hoja de selección (plan de Marco): el cliente firma las placas apartadas antes de facturar. */
export type SelectionUnit = {
  stock_unit_id: string; serial: string; product: string | null; sku: string | null; block: string | null; bundle: string | null;
  length_cm: number | null; width_cm: number | null; qty: number; unit_code: string; image_path: string | null;
};
export type SelectionSheet = {
  id: string; folio: string; status: "pendiente" | "enviada" | "firmada" | "reemplazada"; units: SelectionUnit[]; total_qty: number;
  doc_hash: string; terms_text: string; signed_name: string | null; signed_at: string | null; signed_via: "persona" | "enlace" | null;
  link_expires_at: string | null; link_sent_to: string | null; created_at: string;
};
export const SELECTION_FIELDS = "id, folio, status, units, total_qty, doc_hash, terms_text, signed_name, signed_at, signed_via, link_expires_at, link_sent_to, created_at";

/** Placas asignadas que todavía no están en una hoja firmada. */
export function unsignedUnits(allocated: string[], sheets: Pick<SelectionSheet, "status" | "units">[]): string[] {
  const signed = new Set(sheets.filter((s) => s.status === "firmada").flatMap((s) => s.units.map((u) => u.stock_unit_id)));
  return allocated.filter((id) => !signed.has(id));
}

/** ¿La hoja abierta todavía corresponde a las placas asignadas hoy? */
export function sheetMatches(sheet: Pick<SelectionSheet, "units">, allocated: string[]): boolean {
  const a = new Set(allocated);
  const s = new Set(sheet.units.map((u) => u.stock_unit_id));
  return a.size === s.size && [...a].every((id) => s.has(id));
}
