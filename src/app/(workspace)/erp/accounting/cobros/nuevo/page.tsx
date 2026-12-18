import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";
import { TITLES } from "@/lib/i18n/phrases/titles";
import { todayMx } from "@/lib/tasks";
import { canManageReceipts } from "../shared";
import { ReceiptForm, type ReceiptFormData } from "./receipt-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Nuevo cobro") };
}

const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/.test(v);

/** Nuevo cobro. Llega con ?cliente= desde la cartera o el estado de cuenta. */
export default async function NuevoCobroPage({ searchParams }: { searchParams: Promise<{ cliente?: string }> }) {
  const tr = await getTr(ERP_ACCOUNTING);
  const user = await getCurrentUser();
  if (!canManageReceipts(user.permissions)) redirect("/erp/accounting/cobros");
  const { cliente } = await searchParams;
  const supabase = await createClient();
  const [cust, banks, usd, eur] = await Promise.all([
    supabase.rpc("erp_receipt_customers"),
    supabase.from("bank_accounts").select("id, bank_name, currency_code, account_number, ledger_account").eq("is_active", true).order("position"),
    supabase.from("exchange_rates").select("rate").eq("currency_code", "USD").order("rate_date", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("exchange_rates").select("rate").eq("currency_code", "EUR").order("rate_date", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const data: ReceiptFormData = {
    customers: ((cust.data ?? []) as { id: string; name: string; code: string | null; currencies: string[] }[]),
    banks: (banks.data ?? []) as ReceiptFormData["banks"],
    rates: { USD: usd.data ? Number((usd.data as { rate: number }).rate) : null, EUR: eur.data ? Number((eur.data as { rate: number }).rate) : null },
    today: todayMx(),
  };
  return (
    <div className="space-y-5">
      <PageHeader
        back={{ href: "/erp/accounting/cobros", label: tr("Cobros") }}
        title={tr("Nuevo cobro")}
        lead={tr("Registra el depósito que ya llegó al banco y aplícalo a las facturas del cliente; lo que sobre queda como anticipo de un pedido.")}
      />
      <ReceiptForm data={data} presetCustomer={isId(cliente) ? cliente : null} />
    </div>
  );
}
