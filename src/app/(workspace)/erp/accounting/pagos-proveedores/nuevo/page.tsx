import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { BackLink } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import { TITLES } from "@/lib/i18n/phrases/titles";
import { canManagePayments } from "../shared";
import { PaymentForm, type FormData } from "./payment-form";
import { SCHEDULED_SELECT, type ScheduledPayment } from "@/lib/erp/scheduled-payments";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Nuevo pago a proveedor") };
}

const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/.test(v);

/** Nuevo pago. Llega con ?proveedor= y ?oc= (anticipo desde la OC), ?sipl= (anticipo de embarque) o ?doc=sipl:id / gasto:id (pagar una factura) y ?programado= (pago programado que cubre). */
export default async function NuevoPagoPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const tr = await getTr(ERP_PURCHASES);
  const user = await getCurrentUser();
  if (!canManagePayments(user.permissions)) redirect("/erp/accounting/pagos-proveedores");
  const sp = await searchParams;
  const supabase = await createClient();
  const [sup, banks, usd, eur, pos, sipls, sched] = await Promise.all([
    supabase.from("accounts").select("id, legal_name, trade_name, country").eq("is_supplier", true).eq("is_active", true).order("legal_name").limit(2000),
    supabase.from("bank_accounts").select("id, bank_name, currency_code, account_number, ledger_account").eq("is_active", true).order("position"),
    supabase.from("exchange_rates").select("rate, rate_date").eq("currency_code", "USD").order("rate_date", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("exchange_rates").select("rate, rate_date").eq("currency_code", "EUR").order("rate_date", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("purchase_orders").select("id, folio, supplier_id, currency_code, status").in("status", ["emitida", "parcial", "recibida", "cerrada"]).order("created_at", { ascending: false }).limit(1000),
    supabase.from("supplier_invoices").select("id, folio, supplier_id, container_number, accounts(legal_name, trade_name)").neq("status", "cancelada").order("created_at", { ascending: false }).limit(1000),
    // Pagos programados abiertos (ADR-120): el pago puede cubrir uno y lo cierra.
    supabase.from("scheduled_payments").select(SCHEDULED_SELECT).eq("status", "programado").order("due_date").limit(1000),
  ]);
  const [docType, docId] = (sp.doc ?? "").split(":");
  const data: FormData = {
    suppliers: ((sup.data ?? []) as { id: string; legal_name: string; trade_name: string | null; country: string | null }[]).map((s) => ({ id: s.id, name: s.trade_name || s.legal_name, country: s.country ?? "" })),
    banks: (banks.data ?? []) as FormData["banks"],
    rates: { USD: usd.data ? Number((usd.data as { rate: number }).rate) : null, EUR: eur.data ? Number((eur.data as { rate: number }).rate) : null },
    pos: (pos.data ?? []) as FormData["pos"],
    scheduled: (sched.data ?? []) as unknown as ScheduledPayment[],
    sipls: ((sipls.data ?? []) as unknown as { id: string; folio: string; supplier_id: string; container_number: string | null; accounts: { legal_name: string; trade_name: string | null } | null }[])
      .map((s) => ({ id: s.id, folio: s.folio, supplier_id: s.supplier_id, label: `SIPL ${s.folio}${s.container_number ? ` · ${s.container_number}` : ""}${s.accounts ? ` · ${s.accounts.trade_name || s.accounts.legal_name}` : ""}` })),
  };
  const preset = {
    supplier_id: isId(sp.proveedor) ? sp.proveedor : null,
    po_id: isId(sp.oc) ? sp.oc : null,
    sipl_id: isId(sp.sipl) ? sp.sipl : null,
    doc: (docType === "sipl" || docType === "gasto") && isId(docId) ? { doc_type: docType as "sipl" | "gasto", id: docId } : null,
    scheduled_id: isId(sp.programado) ? sp.programado : null,
  };
  return (
    <div className="space-y-5">
      <BackLink fallback="/erp/accounting/pagos-proveedores" fallbackLabel={tr("Pagos a proveedores")} />
      <PageHeader title={tr("Nuevo pago a proveedor")} description={tr("Registra el pago que ya se hizo en el banco. Aplícalo a sus facturas; lo que sobre queda como anticipo.")} />
      <PaymentForm data={data} preset={preset} />
    </div>
  );
}
