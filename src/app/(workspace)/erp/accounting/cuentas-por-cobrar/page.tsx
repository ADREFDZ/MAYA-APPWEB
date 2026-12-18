import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { Alert } from "@/components/ui";
import { LiveRefresh } from "@/components/realtime/live-refresh";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { TITLES } from "@/lib/i18n/phrases/titles";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";
import { todayMx } from "@/lib/tasks";
import { ArView } from "./ar-view";
import { normalizeCredit, type CreditStatus } from "@/lib/erp/credit";
import { canReadReceivables, loadOpenItems, parseDay } from "./data";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Cuentas por cobrar") };
}

/** Finanzas → Cuentas por cobrar (ADR-130): antigüedad por cliente o por documento, al día que se elija. */
export default async function CuentasPorCobrarPage({ searchParams }: { searchParams: Promise<{ al?: string; ver?: string; filtro?: string }> }) {
  const user = await getCurrentUser();
  if (!canReadReceivables(user.permissions)) redirect("/erp");
  const tr = await getTr(ERP_ACCOUNTING);
  const { al, ver, filtro } = await searchParams;
  const today = todayMx();
  const asOf = parseDay(al, today);
  const supabase = await createClient();
  const [{ items, error }, creditRes] = await Promise.all([loadOpenItems(supabase, asOf), supabase.rpc("erp_credit_status_all")]);
  // Candado de cada cliente hoy (ADR-132).
  const credit = Object.fromEntries(((creditRes.data ?? []) as unknown[]).map(normalizeCredit).filter((c): c is CreditStatus => !!c).map((c) => [c.account_id, c]));
  return (
    <div className="space-y-4">
      <LiveRefresh topics={["erp:receivables:all"]} delay={2000} />
      {error && <Alert tone="danger">{tr("No se pudo cargar la cartera. Intenta de nuevo.")}</Alert>}
      <ArView key={asOf} items={items} asOf={asOf} today={today} params={{ al, ver, filtro }} canStatement credit={credit} canCollect={user.permissions.has("finance.receivables.manage")} />
    </div>
  );
}
