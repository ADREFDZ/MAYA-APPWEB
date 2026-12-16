import type { SelectionUnit } from "./selection-shared";

/** Aviso de material disponible: el cliente firma «Enterado» y corren los días sin costo de almacenaje. */
export type ReadyNotice = {
  id: string;
  folio: string;
  status: "pendiente" | "enviada" | "firmada" | "reemplazada";
  units: SelectionUnit[];
  total_qty: number;
  free_days: number;
  sent_at: string | null;
  ready_since: string | null;
  free_until: string | null;
  notice_text: string | null;
  doc_hash: string | null;
  link_expires_at: string | null;
  link_sent_to: string | null;
  link_revoked_at: string | null;
  signed_name: string | null;
  signed_at: string | null;
  signed_via: "persona" | "enlace" | null;
  created_at: string;
};
export const NOTICE_FIELDS =
  "id, folio, status, units, total_qty, free_days, sent_at, ready_since, free_until, notice_text, doc_hash, link_expires_at, link_sent_to, link_revoked_at, signed_name, signed_at, signed_via, created_at";

/** Hoy en León (YYYY-MM-DD). */
export const todayMx = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86_400_000);

/**
 * Cuánto lleva el material en bodega y cuánto almacenaje se acumula. Solo cuentan las placas que siguen
 * asignadas (no entregadas). Sin tarifa definida, el importe queda en null.
 */
export function storageStatus(n: Pick<ReadyNotice, "units" | "ready_since" | "free_until" | "free_days">, stillInWarehouse: Set<string>, fee: number | null, today = todayMx()) {
  if (!n.ready_since || !n.free_until) return null;
  const pendingUnits = n.units.filter((u) => stillInWarehouse.has(u.stock_unit_id));
  const m2 = pendingUnits.filter((u) => u.unit_code === "M2").reduce((s, u) => s + Number(u.qty), 0);
  const daysIn = Math.max(0, dayDiff(today, n.ready_since));
  const daysOver = Math.max(0, dayDiff(today, n.free_until));
  return {
    daysIn,
    daysOver,
    pending: pendingUnits.length,
    m2: Math.round(m2 * 100) / 100,
    amount: fee !== null && daysOver > 0 ? Math.round(daysOver * m2 * fee * 100) / 100 : null,
    expired: daysOver > 0 && pendingUnits.length > 0,
  };
}
