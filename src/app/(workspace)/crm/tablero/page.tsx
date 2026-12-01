import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { todayInMexico } from "@/lib/crm/config";
import { loadPeople, type CrmOption } from "@/lib/crm/data";
import { PERIODS, computeDashboard, type DDeal, type DLead, type DTask, type PeriodKey } from "@/lib/crm/dashboard";
import { LiveRefresh } from "@/components/realtime/live-refresh";
import { DashboardView } from "@/components/crm/dashboard/dashboard-view";

export const metadata = { title: "Tablero" };

/** Tablero de dirección: solo administración, dirección y gerencia de ventas (crm.config.manage). */
export default async function TableroPage({ searchParams }: { searchParams: Promise<{ periodo?: string; vendedor?: string; dias?: string }> }) {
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
  if (owner) {
    leads = leads.eq("owner_id", owner);
    deals = deals.eq("owner_id", owner);
    tasks = tasks.eq("owner_id", owner);
  }
  const [l, d, t, people, opts] = await Promise.all([
    leads,
    deals,
    tasks,
    loadPeople(),
    supabase.from("crm_options").select("id, list, code, label, position, is_active, color").order("position"),
  ]);
  const data = computeDashboard({ leads: (l.data ?? []) as DLead[], deals: (d.data ?? []) as DDeal[], tasks: (t.data ?? []) as DTask[], today, period, stallDays });

  return (
    <>
      <LiveRefresh topics={["crm:lead:all", "crm:deal:all", "crm:tasks:all"]} delay={2500} />
      <DashboardView
        data={data}
        period={period}
        owner={owner}
        stallDays={stallDays}
        today={today}
        names={people.names}
        sellers={people.sellers}
        options={(opts.data ?? []) as CrmOption[]}
        error={l.error || d.error ? "No se pudieron cargar todos los datos." : null}
      />
    </>
  );
}
