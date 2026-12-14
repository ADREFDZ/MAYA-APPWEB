import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { todayInMexico } from "@/lib/crm/config";
import { loadPeople, type CrmOption } from "@/lib/crm/data";
import { PERIODS, computeDashboard, periodRange, type DDeal, type DLead, type DTask, type PeriodKey } from "@/lib/crm/dashboard";
import { computeErpSales, type DErpDeal, type DOrder, type DPayment, type DRate } from "@/lib/crm/dashboard-erp";
import { ERP_ENABLED } from "@/config/features";
import { LiveRefresh } from "@/components/realtime/live-refresh";
import { DashboardView } from "@/components/crm/dashboard/dashboard-view";
import { getTr } from "@/lib/i18n/server";
import { CRM_PAGES } from "@/lib/i18n/phrases/crm-pages";

export async function generateMetadata() {
  return { title: (await getTr(CRM_PAGES))("Tablero") };
}

/** Tablero de dirección: solo administración, dirección y gerencia de ventas (crm.config.manage). */
export default async function TableroPage({ searchParams }: { searchParams: Promise<{ periodo?: string; vendedor?: string; dias?: string }> }) {
  const tr = await getTr(CRM_PAGES);
  const [sp, user, supabase] = await Promise.all([searchParams, getCurrentUser(), createClient()]);
  if (!user.permissions.has("crm.config.manage") && !user.permissions.has("admin.users.manage")) redirect("/crm/leads");

  const period = (PERIODS.some((p) => p.key === sp.periodo) ? sp.periodo : "mes") as PeriodKey;
  const owner = sp.vendedor && /^[0-9a-f-]{36}$/.test(sp.vendedor) ? sp.vendedor : null;
  const stallDays = [7, 14, 30].includes(Number(sp.dias)) ? Number(sp.dias) : 14;
  const today = todayInMexico();

  let leads = supabase.from("leads").select("id, stage, owner_id, origin, deal_id, created_at, stage_changed_at, disqualify_reason, next_follow_up").limit(10000);
  let deals = supabase
    .from("deals")
    .select("id, name, stage, owner_id, lead_id, value_mxn, value_usd, forecast, expected_close, closed_at, created_at, stage_changed_at, loss_reason, next_follow_up")
    .limit(10000);
  let tasks = supabase.from("crm_tasks").select("owner_id, due_date").is("done_at", null).lt("due_date", today).limit(10000);
  // Paso 7 (ADR-065): cifras del ERP (pedidos, anticipos y tipo de cambio).
  let orders = supabase
    .from("sales_orders")
    .select("id, folio, deal_id, owner_id, status, currency_code, subtotal, discount_total, total, paid_total, confirmed_at, created_at")
    .neq("status", "cancelado")
    .limit(10000);
  const payments = supabase.from("sales_order_payments").select("order_id, amount, currency_code, exchange_rate, received_on, status").eq("status", "registrado").limit(20000);
  const rates = supabase.from("exchange_rates").select("rate_date, rate, source").eq("currency_code", "USD").eq("base_currency_code", "MXN").order("rate_date").limit(5000);
  if (owner) orders = orders.eq("owner_id", owner);
  if (owner) {
    leads = leads.eq("owner_id", owner);
    deals = deals.eq("owner_id", owner);
    tasks = tasks.eq("owner_id", owner);
  }
  const [l, d, t, people, opts, o, pay, fx] = await Promise.all([
    leads,
    deals,
    tasks,
    loadPeople(),
    supabase.from("crm_options").select("id, list, code, label, position, is_active, color").order("position"),
    ERP_ENABLED ? orders : Promise.resolve({ data: [] }),
    ERP_ENABLED ? payments : Promise.resolve({ data: [] }),
    ERP_ENABLED ? rates : Promise.resolve({ data: [] }),
  ]);
  const data = computeDashboard({ leads: (l.data ?? []) as DLead[], deals: (d.data ?? []) as DDeal[], tasks: (t.data ?? []) as DTask[], today, period, stallDays });
  // Mismo día con varias fuentes: gana el DOF (queda al final).
  const rank: Record<string, number> = { documento: 0, manual: 1, banxico: 2, dof: 3 };
  const rateRows = ((fx.data ?? []) as (DRate & { source: string })[]).sort((a, b) => a.rate_date.localeCompare(b.rate_date) || (rank[a.source] ?? 0) - (rank[b.source] ?? 0));
  const erp = ERP_ENABLED
    ? computeErpSales({
        orders: (o.data ?? []) as DOrder[],
        payments: (pay.data ?? []) as DPayment[],
        rates: rateRows,
        deals: (d.data ?? []) as unknown as DErpDeal[],
        today,
        range: periodRange(period, today),
      })
    : null;
  if (erp) for (const row of data.forecastByMonth) row.pedido = erp.pendingByMonth[row.month] ?? 0;

  return (
    <>
      <LiveRefresh topics={ERP_ENABLED ? ["crm:lead:all", "crm:deal:all", "crm:tasks:all", "erp:orders:all"] : ["crm:lead:all", "crm:deal:all", "crm:tasks:all"]} delay={2500} />
      <DashboardView
        data={data}
        period={period}
        owner={owner}
        stallDays={stallDays}
        today={today}
        names={people.names}
        sellers={people.sellers}
        options={(opts.data ?? []) as CrmOption[]}
        erp={erp}
        error={l.error || d.error ? tr("No se pudieron cargar todos los datos.") : null}
      />
    </>
  );
}
