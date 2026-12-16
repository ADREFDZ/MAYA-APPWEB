/** Pagos a proveedor y anticipos (como «Payments» de SPS, amarrados a la OC o a la SIPL). */
export const PAYMENT_READ_PERMS = ["finance.payables.manage", "finance.read", "erp.purchasing.manage", "erp.purchasing.approve", "erp.landed_cost.manage", "finance.costs.read"];
export const canReadPayments = (p: Set<string>) => PAYMENT_READ_PERMS.some((x) => p.has(x));
export const canManagePayments = (p: Set<string>) => p.has("finance.payables.manage");

export type PayMethod = "transferencia" | "cheque" | "efectivo" | "tarjeta" | "otro";
export const METHOD_LABEL: Record<PayMethod, string> = { transferencia: "Transferencia", cheque: "Cheque", efectivo: "Efectivo", tarjeta: "Tarjeta", otro: "Otro" };
export const METHODS = Object.keys(METHOD_LABEL) as PayMethod[];

export const PAYMENT_SELECT =
  "id, folio, supplier_id, paid_on, bank_account_id, method, reference, currency_code, exchange_rate, amount, po_id, sipl_id, notes, status, cancelled_at, cancel_reason, created_at, created_by, accounts(legal_name, trade_name), bank_accounts(bank_name, currency_code), purchase_orders!supplier_payments_po_id_fkey(folio), supplier_invoices!supplier_payments_sipl_id_fkey(folio), supplier_payment_applications(id, doc_type, sipl_id, bill_id, amount, applied_on, with_payment, status, revert_reason, supplier_invoices!supplier_payment_applications_sipl_id_fkey(folio, invoice_number), vendor_bills!supplier_payment_applications_bill_id_fkey(folio, invoice_number))";

export type PaymentApp = {
  id: string;
  doc_type: "sipl" | "gasto";
  sipl_id: string | null;
  bill_id: string | null;
  amount: number;
  applied_on: string;
  with_payment: boolean;
  status: "vigente" | "revertida";
  revert_reason: string | null;
  supplier_invoices: { folio: string; invoice_number: string | null } | null;
  vendor_bills: { folio: string; invoice_number: string | null } | null;
};
export type PaymentRow = {
  id: string;
  folio: string;
  supplier_id: string;
  paid_on: string;
  bank_account_id: string;
  method: PayMethod;
  reference: string | null;
  currency_code: string;
  exchange_rate: number;
  amount: number;
  po_id: string | null;
  sipl_id: string | null;
  notes: string | null;
  status: "registrado" | "cancelado";
  cancelled_at: string | null;
  cancel_reason: string | null;
  created_at: string;
  created_by: string | null;
  accounts: { legal_name: string; trade_name: string | null } | null;
  bank_accounts: { bank_name: string; currency_code: string } | null;
  purchase_orders: { folio: string } | null;
  supplier_invoices: { folio: string } | null;
  supplier_payment_applications: PaymentApp[];
};

const r2 = (n: number) => Math.round(n * 100) / 100;
/** Aplicado (vigente) y lo que queda como anticipo. */
export function paymentTotals(p: Pick<PaymentRow, "amount" | "status" | "supplier_payment_applications">) {
  const applied = r2(p.supplier_payment_applications.filter((a) => a.status === "vigente").reduce((s, a) => s + Number(a.amount), 0));
  return { applied, unapplied: p.status === "registrado" ? r2(Number(p.amount) - applied) : 0 };
}
export const appDocLabel = (a: PaymentApp) =>
  a.doc_type === "sipl" ? `SIPL ${a.supplier_invoices?.folio ?? ""}` : `Gasto ${a.vendor_bills?.folio ?? ""}`;
export const appDocHref = (a: PaymentApp) => (a.doc_type === "sipl" ? `/erp/purchases/sipl/${a.sipl_id}` : `/erp/purchases/gastos/${a.bill_id}`);

/** Documentos abiertos y anticipos que devuelve erp_supplier_payables. */
export type OpenDoc = { doc_type: "sipl" | "gasto"; id: string; folio: string; number: string | null; date: string; due: string | null; currency: string; total: number; paid: number; balance: number; held: boolean };
export type Advance = { id: string; folio: string; paid_on: string; currency?: string; amount?: number; unapplied: number; fx?: number; po_folio: string | null; sipl_folio: string | null };
export type Payables = { docs: OpenDoc[]; advances: Advance[] };
/** Tarjeta «Pagos» de una SIPL o factura de gasto (erp_doc_payments). */
export type DocPayments = {
  total: number; paid: number; balance: number; currency: string; supplier_id: string;
  applications: { id: string; payment_id: string; folio: string; applied_on: string; amount: number; with_payment: boolean; reference: string | null }[];
  advances: Advance[];
};
export const advanceLink = (a: Pick<Advance, "po_folio" | "sipl_folio">) => (a.po_folio ? `OC ${a.po_folio}` : a.sipl_folio ? `SIPL ${a.sipl_folio}` : "");
