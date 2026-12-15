import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { todayInMexico } from "@/lib/crm/config";
import { loadPeople } from "@/lib/crm/data";
import { computeErpSales, type DOrder, type DRate } from "@/lib/crm/dashboard-erp";
import { monthBounds, type GoalRow } from "@/lib/crm/goals";
import { ERP_ENABLED } from "@/config/features";
import { LiveRefresh } from "@/components/realtime/live-refresh";
import { getTr } from "@/lib/i18n/server";
import { CRM_PAGES } from "@/lib/i18n/phrases/crm-pages";
import { GoalsView, type SellerGoal } from "./goals-view";

export async function generateMetadata() {
  return { title: (await getTr(CRM_PAGES))("Metas") };
}

/** Metas mensuales por vendedor: gerencia captura la meta; el avance sale de los datos. */
export default async function MetasPage({ searchParams }: { searchParams: Promise<{ mes?: string }> }) {
  const [{ mes }, user] = await Promise.all([searchParams, getCurrentUser()]);
  if (!user.permissions.has("crm.config.manage")) redirect("/crm/leads");
  const tr = await getTr(CRM_PAGES);
  const today = todayInMexico();
  const month = mes && /^\d{4}-(0[1-9]|1[0-2])$/.test(mes) ? mes : today.slice(0, 7);
  const { from, to, first } = monthBounds(month);

  const supabase = await createClient();
  const [people, goals, counts, orders, fx] = await Promise.all([
    loadPeople(),
    supabase.from("crm_sales_goals").select("owner_id, month, sold_mxn, quotes_sent, leads_attended").eq("month", first),
    supabase.rpc("crm_goal_counts", { p_from: from, p_to: to }),
    ERP_ENABLED
      ? supabase
          .from("sales_orders")
          .select("id, folio, deal_id, owner_id, status, currency_code, subtotal, discount_total, total, paid_total, confirmed_at, created_at")
          .in("status", ["confirmado", "cerrado"])
          .gte("confirmed_at", `${from}T00:00:00-06:00`)
          .lte("confirmed_at", `${to}T23:59:59-06:00`)
          .limit(10000)
      : Promise.resolve({ data: [] }),
    ERP_ENABLED
      ? supabase.from("exchange_rates").select("rate_date, rate, source").eq("currency_code", "USD").eq("base_currency_code", "MXN").order("rate_date").limit(5000)
      : Promise.resolve({ data: [] }),
  ]);

  const rank: Record<string, number> = { documento: 0, manual: 1, banxico: 2, dof: 3 };
  const rates = ((fx.data ?? []) as (DRate & { source: string })[]).sort((a, b) => a.rate_date.localeCompare(b.rate_date) || (rank[a.source] ?? 0) - (rank[b.source] ?? 0));
  const erp = computeErpSales({ orders: (orders.data ?? []) as DOrder[], payments: [], rates, deals: [], today, range: { from, to } });
  const countBy = new Map(((counts.data ?? []) as { owner_id: string; quotes_sent: number; leads_attended: number }[]).map((c) => [c.owner_id, c]));
  const goalBy = new Map(((goals.data ?? []) as GoalRow[]).map((g) => [g.owner_id, g]));

  // Vendedores activos más quien tenga meta o avance este mes.
  const ids = [...new Set([...people.sellers.map((s) => s.id), ...goalBy.keys(), ...countBy.keys(), ...Object.keys(erp.bySeller)])];
  const rows: SellerGoal[] = ids
    .map((id) => ({
      id,
      name: people.names[id] ?? "—",
      goal: goalBy.get(id) ?? null,
      actual: {
        sold_mxn: erp.bySeller[id]?.soldMxn ?? 0,
        quotes_sent: countBy.get(id)?.quotes_sent ?? 0,
        leads_attended: countBy.get(id)?.leads_attended ?? 0,
      },
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "es"));

  return (
    <div className="space-y-6">
      <LiveRefresh topics={["crm:goals:all", "erp:orders:all", "crm:lead:all"]} delay={2500} />
      <PageHeader
        eyebrow={tr("CRM · Ventas")}
        title={tr("Metas")}
        description={tr("Meta del mes por vendedor y su avance. Vendido: pedidos confirmados del mes, sin IVA, en pesos (lo mismo que el Tablero).")}
      />
      <GoalsView month={month} today={today} rows={rows} />
    </div>
  );
}
