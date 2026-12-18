import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { Alert } from "@/components/ui";
import { LiveRefresh } from "@/components/realtime/live-refresh";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { TITLES } from "@/lib/i18n/phrases/titles";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";
import { todayMx } from "@/lib/tasks";
import { addDays, agingByCustomer, type AccountMove } from "@/lib/erp/receivables";
import { canReadReceivables, loadOpenItems, parseDay } from "../../../../accounting/cuentas-por-cobrar/data";
import { StatementView, type StatementCustomer } from "./statement-view";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Estado de cuenta") };
}

/** Estado de cuenta del cliente (ADR-130). Por omisión, los últimos 90 días. */
export default async function EstadoDeCuentaPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ desde?: string; hasta?: string }> }) {
  const user = await getCurrentUser();
  if (!canReadReceivables(user.permissions)) redirect("/erp");
  const tr = await getTr(ERP_ACCOUNTING);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { desde, hasta } = await searchParams;
  const today = todayMx();
  const to = parseDay(hasta, today);
  const from = parseDay(desde, today) <= to && desde ? parseDay(desde, today) : addDays(to, -90);
  const supabase = await createClient();
  const [head, moves, open] = await Promise.all([
    supabase.rpc("erp_customer_header", { p_account: id }),
    supabase.rpc("erp_customer_moves", { p_account: id }),
    loadOpenItems(supabase, to, id),
  ]);
  if (!head.error && !head.data) notFound();
  const customer = head.data as StatementCustomer | null;
  const list = ((moves.data ?? []) as Record<string, unknown>[]).map((m) => ({ ...(m as unknown as AccountMove), charge: Number(m.charge), credit: Number(m.credit) }));
  return (
    <div className="space-y-4">
      <LiveRefresh topics={["erp:receivables:all"]} delay={2000} />
      {(head.error || moves.error || open.error) && <Alert tone="danger">{tr("No se pudo cargar el estado de cuenta. Intenta de nuevo.")}</Alert>}
      {customer && (
        <StatementView
          key={`${from}|${to}`}
          customer={{ ...customer, credit_days: Number(customer.credit_days ?? 0), credit_limit: customer.credit_limit === null ? null : Number(customer.credit_limit) }}
          moves={list}
          aging={agingByCustomer(open.items, to)}
          from={from}
          to={to}
          today={today}
          canCollect={user.permissions.has("finance.receivables.manage")}
        />
      )}
    </div>
  );
}
