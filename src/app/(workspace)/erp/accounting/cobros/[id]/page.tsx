import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { TITLES } from "@/lib/i18n/phrases/titles";
import { todayMx } from "@/lib/tasks";
import { normalizeReceipt, type Receipt } from "@/lib/erp/receipts";
import { canManageReceipts, canReadReceipts } from "../shared";
import { ReceiptView } from "./receipt-view";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Cobro") };
}

export default async function CobroPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await getCurrentUser();
  if (!canReadReceipts(user.permissions)) redirect("/erp");
  const supabase = await createClient();
  const [rec, people] = await Promise.all([supabase.rpc("erp_receipts", { p_id: id }), supabase.rpc("crm_people")]);
  const row = ((rec.data ?? []) as Receipt[])[0];
  if (!row) notFound();
  return (
    <ReceiptView
      receipt={normalizeReceipt(row)}
      canManage={canManageReceipts(user.permissions)}
      people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
      userId={user.id}
      today={todayMx()}
    />
  );
}
