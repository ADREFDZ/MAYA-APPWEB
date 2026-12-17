import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { TITLES } from "@/lib/i18n/phrases/titles";
import { PAYMENT_SELECT, canManagePayments, canReadPayments, type PaymentRow } from "./shared";
import { PaymentsView } from "./payments-view";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Pagos a proveedores") };
}

/** Pagos a proveedores (Payments de SPS). Lo no aplicado a una factura es anticipo y está ligado a su OC o SIPL. */
export default async function PagosProveedoresPage({ searchParams }: { searchParams: Promise<{ filtro?: string }> }) {
  const user = await getCurrentUser();
  if (!canReadPayments(user.permissions)) redirect("/erp");
  const { filtro } = await searchParams;
  const supabase = await createClient();
  const { data, error } = await supabase.from("supplier_payments").select(PAYMENT_SELECT).order("paid_on", { ascending: false }).order("folio", { ascending: false }).limit(2000);
  return <PaymentsView initialRows={(data ?? []) as unknown as PaymentRow[]} params={{ filtro }} canCreate={canManagePayments(user.permissions)} loadError={!!error} />;
}
