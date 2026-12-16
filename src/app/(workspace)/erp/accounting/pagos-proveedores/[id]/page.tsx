import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { TITLES } from "@/lib/i18n/phrases/titles";
import { PAYMENT_SELECT, canManagePayments, canReadPayments, type PaymentRow } from "../shared";
import { PaymentView } from "./payment-view";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Pago a proveedor") };
}

export default async function PagoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await getCurrentUser();
  if (!canReadPayments(user.permissions)) redirect("/erp");
  const supabase = await createClient();
  const [pay, people] = await Promise.all([
    supabase.from("supplier_payments").select(PAYMENT_SELECT).eq("id", id).maybeSingle(),
    supabase.rpc("crm_people"),
  ]);
  if (!pay.data) notFound();
  return (
    <PaymentView
      payment={pay.data as unknown as PaymentRow}
      canManage={canManagePayments(user.permissions)}
      people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
      userId={user.id}
    />
  );
}
