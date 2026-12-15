import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";
import { LiveRefresh } from "@/components/realtime/live-refresh";
import { PERIOD_FIELDS, type PeriodRow } from "../shared";
import { PeriodsView, type MonthStats, type PendingRow } from "./periods-view";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(ERP_ACCOUNTING))("Periodos y cierre") };
}

/** Periodos: se cierra un mes a la vez, en orden, desde el mes de arranque. Reabrir lo autoriza Dirección. */
export default async function PeriodosPage() {
  const tr = await getTr(ERP_ACCOUNTING);
  const user = await getCurrentUser();
  if (!user.permissions.has("finance.accounting.read")) redirect("/erp");
  const supabase = await createClient();
  const settings = await supabase.from("acc_settings").select("start_period").maybeSingle();
  const start = (settings.data as { start_period?: string | null } | null)?.start_period ?? null;
  const [periods, entries, pending] = await Promise.all([
    supabase.from("acc_periods").select(PERIOD_FIELDS).order("period"),
    start ? supabase.from("acc_entries").select("period, total").gte("period", start).limit(50000) : Promise.resolve({ data: [] as { period: string; total: number }[] }),
    supabase.from("acc_pending").select("id, rule_code, source_label, event_date, reason").is("resolved_at", null).order("event_date").limit(500),
  ]);
  const stats: Record<string, MonthStats> = {};
  for (const e of (entries.data ?? []) as { period: string; total: number }[]) {
    const s = (stats[e.period] ??= { entries: 0, total: 0 });
    s.entries += 1;
    s.total += Number(e.total) || 0;
  }
  return (
    <div className="space-y-6">
      <LiveRefresh topics={["erp:accounting:all"]} delay={3000} />
      <PageHeader title={tr("Periodos y cierre")} description={tr("Se cierra un mes a la vez, en orden. Un mes cerrado no acepta movimientos con su fecha.")} />
      {settings.error && <Alert tone="danger">{tr("No se pudo cargar. Revisa que se haya corrido la migración de contabilidad.")}</Alert>}
      <PeriodsView
        start={start}
        periods={(periods.data ?? []) as PeriodRow[]}
        stats={stats}
        pending={(pending.data ?? []) as PendingRow[]}
        canSetup={user.permissions.has("finance.accounting.manage")}
        canClose={user.permissions.has("finance.accounting.close")}
        canReopen={user.permissions.has("finance.accounting.reopen")}
      />
    </div>
  );
}
