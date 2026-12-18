import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { PURCHASING_PERMS, SUPPLIER_SELECT, canSeePurchaseCosts, type PurchaseTotals, type SupplierRow } from "../../shared";
import { PAYMENT_READ_PERMS, canManagePayments, type Payables } from "../../../accounting/pagos-proveedores/shared";
import { SupplierDetail, type SupplierBill, type SupplierPayment, type SupplierPo, type SupplierSipl } from "./supplier-detail";
import { getTr } from "@/lib/i18n/server";
import { DocTasks } from "@/components/tasks/doc-tasks";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Proveedores") };
}

/** Ficha del proveedor con el molde de documento (ADR-106): datos, compras, lo que se le debe y lo que viene en camino. */
export default async function ProveedorPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ pendiente?: string }> }) {
  const [{ id }, { pendiente }] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await getCurrentUser();
  const p = user.permissions;
  if (!PURCHASING_PERMS.some((x) => p.has(x)) && !PAYMENT_READ_PERMS.some((x) => p.has(x))) redirect("/");
  const supabase = await createClient();
  const { data } = await supabase.from("accounts").select(SUPPLIER_SELECT).eq("id", id).eq("is_supplier", true).maybeSingle();
  // RLS responde «no encontrado» también cuando no hay permiso: no se revela si existe.
  if (!data) notFound();
  const canPayables = PAYMENT_READ_PERMS.some((x) => p.has(x));
  // Los importes de las OC no se leen con un SELECT normal: solo con erp_purchase_totals y si se pueden ver costos.
  const showCosts = canSeePurchaseCosts(p);
  const [pos, sipls, bills, payments, payables, totals] = await Promise.all([
    supabase.from("purchase_orders").select("id, folio, status, currency_code, created_at, issued_at, purchase_order_lines(id), supplier_invoices(id)").eq("supplier_id", id).neq("status", "cancelada").order("created_at", { ascending: false }).limit(200),
    supabase.from("supplier_invoices").select("id, folio, status, transit_status, eta, container_number, invoice_number, invoice_date, received_on, purchase_orders(folio)").eq("supplier_id", id).neq("status", "cancelada").order("created_at", { ascending: false }).limit(200),
    supabase.from("vendor_bills").select("id, folio, bill_kind, invoice_number, invoice_date, due_date, total, currency_code, status").eq("vendor_id", id).eq("status", "abierta").order("invoice_date", { ascending: false }).limit(200),
    canPayables ? supabase.from("supplier_payments").select("id, folio, paid_on, amount, currency_code, status, reference").eq("supplier_id", id).order("paid_on", { ascending: false }).limit(100) : Promise.resolve({ data: [] }),
    canPayables ? supabase.rpc("erp_supplier_payables", { p_supplier: id, p_currency: null }) : Promise.resolve({ data: null }),
    showCosts ? supabase.rpc("erp_purchase_totals") : Promise.resolve({ data: null }),
  ]);
  return (
    <SupplierDetail
      supplier={data as unknown as SupplierRow}
      pos={(pos.data ?? []) as unknown as SupplierPo[]}
      sipls={(sipls.data ?? []) as unknown as SupplierSipl[]}
      bills={(bills.data ?? []) as unknown as SupplierBill[]}
      payments={(payments.data ?? []) as unknown as SupplierPayment[]}
      payables={(payables.data ?? null) as Payables | null}
      poTotals={showCosts ? ((totals.data as PurchaseTotals | null)?.po ?? {}) : null}
      canEdit={p.has("erp.purchasing.manage")}
      canPay={canManagePayments(p)}
      tasks={<DocTasks docType="proveedor" docId={id} docLabel={`Proveedor ${(data as unknown as SupplierRow).trade_name || (data as unknown as SupplierRow).legal_name}`} focus={pendiente} className="max-lg:order-2" />}
    />
  );
}
