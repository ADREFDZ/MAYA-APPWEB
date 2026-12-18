/**
 * Cobros de clientes (ADR-131): un depósito se aplica a facturas con saldo y, lo que sobre, como anticipo de un
 * pedido del cliente. Reglas puras para la pantalla «Nuevo cobro» y la lista (la base vuelve a validar todo).
 */

/** Factura con saldo (erp_receipt_open_docs), de la más vencida a la más nueva. */
export type ReceiptInvoice = {
  id: string;
  order_id: string;
  order_folio: string;
  delivery_folio: string;
  cfdi_uuid: string;
  date: string;
  due: string;
  total: number;
  balance: number;
};
/** Pedido abierto que puede recibir anticipo: «room» es lo que le falta por cobrar. */
export type ReceiptOrder = {
  id: string;
  folio: string;
  project: string | null;
  status: "por_confirmar" | "confirmado";
  date: string;
  total: number;
  paid: number;
  room: number;
  /** Lo que falta para el anticipo mínimo (solo pedidos por confirmar). */
  min_needed: number;
};
export type OpenDocs = { credit_days: number; invoices: ReceiptInvoice[]; orders: ReceiptOrder[] };

/** Tope del ajuste por redondeo: 1.00 de la moneda de la factura (decisión de Adrian, 18 dic 2026). */
export const ROUNDING_MAX = 1;

export const r2 = (n: number) => Math.round(n * 100) / 100;
export const invKey = (id: string) => `f:${id}`;
export const ordKey = (id: string) => `p:${id}`;

/**
 * «Aplicar a lo más antiguo»: llena las facturas en el orden recibido (más vencida primero) hasta agotar el monto.
 * Si sobra y el cliente tiene un solo pedido abierto, el sobrante va como su anticipo; con varios, lo elige la persona.
 */
export function autoApply(amount: number, invoices: ReceiptInvoice[], orders: ReceiptOrder[]): Record<string, number> {
  const out: Record<string, number> = {};
  let left = r2(Math.max(amount, 0));
  for (const i of invoices) {
    if (left <= 0) break;
    const take = r2(Math.min(left, i.balance));
    if (take > 0) {
      out[invKey(i.id)] = take;
      left = r2(left - take);
    }
  }
  if (left > 0 && orders.length === 1) {
    const take = r2(Math.min(left, orders[0].room));
    if (take > 0) out[ordKey(orders[0].id)] = take;
  }
  return out;
}

/** Aplicado y lo que falta por asignar (negativo = se aplicó de más). */
export function receiptTotals(amount: number, apply: Record<string, number>) {
  const applied = r2(Object.values(apply).reduce((s, v) => s + (Number.isFinite(v) && v > 0 ? v : 0), 0));
  return { applied, left: r2(r2(amount) - applied) };
}

/** Facturas que quedan con un saldo de centavos (más de 0 y hasta 1.00) después de lo que se les aplica. */
export function roundingCandidates(invoices: ReceiptInvoice[], apply: Record<string, number>) {
  return invoices
    .map((i) => ({ invoice: i, applied: apply[invKey(i.id)] ?? 0 }))
    .filter((x) => x.applied > 0)
    .map((x) => ({ invoice: x.invoice, residue: r2(x.invoice.balance - x.applied) }))
    .filter((x) => x.residue > 0 && x.residue <= ROUNDING_MAX);
}

/** Días vencidos al día dado (0 si aún no vence). */
export function daysLate(due: string, today: string) {
  const d = (Date.parse(today) - Date.parse(due)) / 86_400_000;
  return d > 0 ? Math.floor(d) : 0;
}

/** Renglón de la lista y del detalle (erp_receipts). */
export type ReceiptApp = {
  id: string;
  folio: string;
  kind: "factura" | "anticipo";
  order_id: string;
  order_folio: string;
  project: string | null;
  invoice_id: string | null;
  delivery_folio: string | null;
  cfdi_uuid: string | null;
  amount: number;
  status: "registrado" | "anulado";
};
export type ReceiptRounding = { id: string; invoice_id: string; delivery_folio: string; order_folio: string; amount: number; status: "vigente" | "anulado" };
export type ReceiptMethod = "transferencia" | "cheque" | "efectivo" | "tarjeta" | "otro";
export type Receipt = {
  id: string;
  folio: string;
  account_id: string;
  account_name: string;
  received_on: string;
  bank_account_id: string;
  bank_name: string | null;
  bank_last4: string | null;
  method: ReceiptMethod;
  reference: string | null;
  currency_code: string;
  exchange_rate: number | null;
  amount: number;
  notes: string | null;
  status: "registrado" | "anulado";
  voided_on: string | null;
  void_reason: string | null;
  created_at: string;
  created_by: string | null;
  apps: ReceiptApp[];
  roundings: ReceiptRounding[];
};

/** Importes como número (la base los manda como texto o número). */
export function normalizeReceipt(r: Receipt): Receipt {
  return {
    ...r,
    amount: Number(r.amount),
    exchange_rate: r.exchange_rate === null ? null : Number(r.exchange_rate),
    apps: (r.apps ?? []).map((a) => ({ ...a, amount: Number(a.amount) })),
    roundings: (r.roundings ?? []).map((x) => ({ ...x, amount: Number(x.amount) })),
  };
}

/** Lo que el cobro puso como anticipo de pedidos (renglones vigentes). */
export const receiptAdvance = (r: Pick<Receipt, "apps">) =>
  r2(r.apps.filter((a) => a.kind === "anticipo" && a.status === "registrado").reduce((s, a) => s + a.amount, 0));

/** Totales del mes por moneda: cobrado, aplicado a facturas y como anticipo (cobros vigentes). */
export function monthTotals(rows: Receipt[], month: string) {
  const m = new Map<string, { received: number; invoices: number; advances: number }>();
  for (const r of rows) {
    if (r.status !== "registrado" || !r.received_on.startsWith(month)) continue;
    const t = m.get(r.currency_code) ?? { received: 0, invoices: 0, advances: 0 };
    t.received = r2(t.received + r.amount);
    for (const a of r.apps) {
      if (a.status !== "registrado") continue;
      if (a.kind === "factura") t.invoices = r2(t.invoices + a.amount);
      else t.advances = r2(t.advances + a.amount);
    }
    m.set(r.currency_code, t);
  }
  return [...m.entries()].sort((a, b) => (a[0] === "MXN" ? -1 : b[0] === "MXN" ? 1 : a[0].localeCompare(b[0])));
}
