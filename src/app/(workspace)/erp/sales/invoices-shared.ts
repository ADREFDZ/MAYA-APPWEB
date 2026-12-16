/** Facturación de entregas (plan de Marco, bloque 2): estado de cuenta del pedido. Sin costos: lo ve Ventas. */
export type StatementInvoice = {
  id: string; cfdi_uuid: string; cfdi_date: string; payment_method: "PPD" | "PUE";
  subtotal: number; tax_total: number; total: number; advance_applied: number; credit_note_uuid: string | null;
  paid: number; balance: number;
};
export type StatementRow = {
  delivery_id: string; folio: string; status: "por_surtir" | "surtida" | "entregada" | "cancelada"; created_at: string; authorized: boolean;
  slabs: number; qty_m2: number; subtotal: number; tax_total: number; total: number; suggested_advance: number;
  invoice: StatementInvoice | null;
};
export type Statement = {
  order_total: number; currency: string; collected: number; applied: number; available: number; pct: number;
  invoiced: number; due_before_load: number; not_in_delivery: number; rows: StatementRow[];
};

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const shortUuid = (u: string | null | undefined) => (u ? `${u.slice(0, 4)}…${u.slice(-4)}`.toUpperCase() : "—");
export const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

/** Problemas de la factura antes de mandarla (la base vuelve a revisar todo). */
export function invoiceProblems(v: { cfdi_uuid: string; cfdi_date: string; payment_method: string; advance: number; credit_note_uuid: string }, row: Pick<StatementRow, "total" | "suggested_advance">, today: string): string[] {
  const out: string[] = [];
  if (!UUID_RE.test(v.cfdi_uuid.trim())) out.push("Captura el UUID de la factura (36 caracteres).");
  if (!v.cfdi_date || v.cfdi_date > today) out.push("Captura la fecha del CFDI (no futura).");
  if (v.advance < 0) out.push("El anticipo no puede ser negativo.");
  if (v.advance > row.suggested_advance + 0.005) out.push("El anticipo no puede pasar del sugerido.");
  if (v.advance > 0 && !UUID_RE.test(v.credit_note_uuid.trim())) out.push("Captura el UUID del CFDI de egreso que aplica el anticipo.");
  if (v.payment_method === "PUE" && round2(row.total - v.advance) > 0) out.push("PUE solo si la entrega ya está pagada; con saldo va PPD.");
  return out;
}
