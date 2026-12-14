import { redirect } from "next/navigation";
import { ButtonLink, PageHeader } from "@/components/ui";
import { LiveRefresh } from "@/components/realtime/live-refresh";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { BILL_READ_PERMS, BILL_SELECT, canManageBills, type BillRow } from "../shared";
import { BillsView } from "./bills-view";
import { getTr } from "@/lib/i18n/server";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Facturas de fletes") };
}

/** Freight Bills de SPS: cada gasto de un embarque, ligado a su SIPL para el costo aterrizado. */
export default async function GastosPage() {
  const tr = await getTr(ERP_PURCHASES);
  const user = await getCurrentUser();
  const p = user.permissions;
  if (!BILL_READ_PERMS.some((x) => p.has(x))) redirect("/");
  const supabase = await createClient();
  const { data } = await supabase.from("vendor_bills").select(BILL_SELECT).order("invoice_date", { ascending: false }).order("created_at", { ascending: false }).limit(3000);
  return (
    <div className="space-y-6">
      <LiveRefresh topics={["erp:purchasing:all"]} />
      <PageHeader
        title={tr("Facturas de fletes")}
        description={tr("Fletes, aduana, maniobras, seguros y demás gastos. Ligados a una SIPL se reparten en el costo aterrizado de sus placas, como en SPS.")}
        actions={canManageBills(p) ? <ButtonLink href="/erp/purchases/gastos/nueva" size="sm">{tr("+ Nueva factura")}</ButtonLink> : undefined}
      />
      <BillsView rows={(data ?? []) as unknown as BillRow[]} />
    </div>
  );
}
