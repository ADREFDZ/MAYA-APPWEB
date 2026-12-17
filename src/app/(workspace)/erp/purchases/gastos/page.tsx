import { redirect } from "next/navigation";
import { LiveRefresh } from "@/components/realtime/live-refresh";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { BILL_READ_PERMS, BILL_SELECT, canManageBills, type BillRow } from "../shared";
import { BillsView } from "./bills-view";
import { getTr } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Facturas de fletes") };
}

/** Freight Bills de SPS: cada gasto de un embarque, ligado a su SIPL para el costo aterrizado. */
export default async function GastosPage() {
  const user = await getCurrentUser();
  const p = user.permissions;
  if (!BILL_READ_PERMS.some((x) => p.has(x))) redirect("/");
  const supabase = await createClient();
  const { data } = await supabase.from("vendor_bills").select(BILL_SELECT).order("invoice_date", { ascending: false }).order("created_at", { ascending: false }).limit(3000);
  return (
    <>
      <LiveRefresh topics={["erp:purchasing:all"]} />
      <BillsView rows={(data ?? []) as unknown as BillRow[]} canCreate={canManageBills(p)} />
    </>
  );
}
