/** Pagos programados a proveedor (ADR-120): tipos y la propuesta inicial al programar. */

export type ScheduledStatus = "programado" | "pagado" | "cancelado";

export type ScheduledPayment = {
  id: string;
  doc_type: "oc" | "sipl";
  po_id: string | null;
  sipl_id: string | null;
  supplier_id: string;
  currency_code: string;
  amount: number;
  pct: number | null;
  concept: string;
  due_date: string;
  payer_id: string;
  notes: string | null;
  status: ScheduledStatus;
  payment_id: string | null;
  paid_at: string | null;
  cancel_reason: string | null;
  created_at: string;
  /** Folio del pago con que se pagó. */
  supplier_payments?: { folio: string } | null;
};

export const SCHEDULED_SELECT =
  "id, doc_type, po_id, sipl_id, supplier_id, currency_code, amount, pct, concept, due_date, payer_id, notes, status, payment_id, paid_at, cancel_reason, created_at, supplier_payments(folio)";

/** Para la lista de Finanzas: con proveedor y folio del documento. */
export const SCHEDULED_LIST_SELECT = `${SCHEDULED_SELECT}, accounts(legal_name, trade_name), purchase_orders(folio), supplier_invoices(folio)`;
export type ScheduledRow = ScheduledPayment & {
  accounts: { legal_name: string; trade_name: string | null } | null;
  purchase_orders: { folio: string } | null;
  supplier_invoices: { folio: string } | null;
};

/** Fila del diálogo «Programar pagos». */
export type ProposalRow = { concept: string; pct: string; amount: string; due_date: string; payer_id: string };

const r2 = (n: number) => Math.round(n * 100) / 100;
const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

/**
 * Propuesta editable con las condiciones del proveedor (no se interpreta el texto libre de la OC):
 * - con anticipo (entre 0 y 100%): «Anticipo X%» hoy y «Saldo Y%» en la fecha de llegada (ETA) o a 30 días;
 * - anticipo 100%: un solo pago hoy;
 * - sin anticipo: un solo pago a los días de crédito del proveedor (0 = hoy).
 * Solo reparte lo que falta por programar (total menos lo ya programado o pagado).
 */
export function proposeSchedule(opts: {
  total: number;
  programmed: number;
  advancePct: number | null;
  days: number | null;
  today: string;
  eta?: string | null;
  payer: string;
}): ProposalRow[] {
  const { total, programmed, today, payer } = opts;
  const rest = r2(Math.max(total - programmed, 0));
  const fmt = (n: number) => (n > 0 ? n.toFixed(2) : "");
  const pctOf = (n: number) => (total > 0 && n > 0 ? String(r2((n / total) * 100)) : "");
  const adv = opts.advancePct ?? 0;
  const later = opts.eta && opts.eta > today ? opts.eta : addDays(today, 30);
  // Ya hay pagos programados: se propone solo el resto, en un pago.
  if (programmed > 0.004 || total <= 0) {
    return [{ concept: programmed > 0.004 ? "Saldo" : "Pago", pct: pctOf(rest), amount: fmt(rest), due_date: later, payer_id: payer }];
  }
  if (adv > 0 && adv < 100) {
    const a = r2((total * adv) / 100);
    return [
      { concept: `Anticipo ${r2(adv)}%`, pct: String(r2(adv)), amount: fmt(a), due_date: today, payer_id: payer },
      { concept: `Saldo ${r2(100 - adv)}%`, pct: String(r2(100 - adv)), amount: fmt(r2(total - a)), due_date: later, payer_id: payer },
    ];
  }
  if (adv >= 100) return [{ concept: "Anticipo 100%", pct: "100", amount: fmt(total), due_date: today, payer_id: payer }];
  return [{ concept: "Pago", pct: "100", amount: fmt(total), due_date: addDays(today, Math.max(opts.days ?? 0, 0)), payer_id: payer }];
}

/** Programado, pagado y lo que falta por programar de un documento (por moneda del documento). */
export function scheduleTotals(rows: Pick<ScheduledPayment, "amount" | "status">[], total: number) {
  const live = rows.filter((r) => r.status !== "cancelado");
  const programmed = r2(live.reduce((s, r) => s + Number(r.amount), 0));
  const paid = r2(live.filter((r) => r.status === "pagado").reduce((s, r) => s + Number(r.amount), 0));
  return { programmed, paid, unscheduled: r2(Math.max(total - programmed, 0)), pending: r2(programmed - paid) };
}
