import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { TITLES } from "@/lib/i18n/phrases/titles";
import { canSeePurchaseCosts } from "../../purchases/shared";
import { scheduledAccess } from "../../purchases/scheduled-data";
import { SCHEDULED_LIST_SELECT, type ScheduledRow } from "@/lib/erp/scheduled-payments";
import { ScheduledView } from "./scheduled-view";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Pagos programados") };
}

/** Finanzas → Pagos programados (ADR-120): la agenda de pagos a proveedores de todas las OC y SIPL. */
export default async function PagosProgramadosPage({ searchParams }: { searchParams: Promise<{ filtro?: string }> }) {
  const user = await getCurrentUser();
  const access = scheduledAccess(user.permissions, canSeePurchaseCosts(user.permissions));
  if (!access.read) redirect("/erp");
  const { filtro } = await searchParams;
  const supabase = await createClient();
  const { data, error } = await supabase.from("scheduled_payments").select(SCHEDULED_LIST_SELECT).order("due_date").limit(2000);
  return <ScheduledView initialRows={(data ?? []) as unknown as ScheduledRow[]} params={{ filtro }} canManage={access.manage} canPay={access.pay} loadError={!!error} />;
}
