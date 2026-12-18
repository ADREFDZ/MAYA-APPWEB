import type { createClient } from "@/lib/supabase/server";
import { SCHEDULED_SELECT, type ScheduledPayment } from "@/lib/erp/scheduled-payments";

type Supa = Awaited<ReturnType<typeof createClient>>;
type Perms = Set<string>;

/** Quién ve, programa y paga (igual que la base: private.can_read_supplier_payments y private.sp_can_manage). */
export const scheduledAccess = (p: Perms, showCosts: boolean) => ({
  read: p.has("finance.payables.manage") || p.has("finance.read") || showCosts,
  manage: p.has("finance.payables.manage") || p.has("erp.purchasing.manage"),
  pay: p.has("finance.payables.manage"),
});

/** Pagos programados de una OC o SIPL y las condiciones de pago del proveedor (para la propuesta). */
export async function loadScheduled(supabase: Supa, doc: { type: "oc" | "sipl"; id: string }, supplierId: string) {
  const [rows, sup] = await Promise.all([
    supabase.from("scheduled_payments").select(SCHEDULED_SELECT).eq(doc.type === "oc" ? "po_id" : "sipl_id", doc.id).order("due_date"),
    supabase.from("accounts").select("payment_terms(name, days, advance_pct)").eq("id", supplierId).maybeSingle(),
  ]);
  const terms = (sup.data as { payment_terms: { name: string; days: number | null; advance_pct: number | null } | null } | null)?.payment_terms ?? null;
  return {
    rows: (rows.data ?? []) as unknown as ScheduledPayment[],
    supplierTerms: terms ? { name: terms.name, days: terms.days, advance_pct: terms.advance_pct === null ? null : Number(terms.advance_pct) } : null,
  };
}
