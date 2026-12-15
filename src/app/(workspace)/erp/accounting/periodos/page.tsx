import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";
import { lastMonths } from "@/lib/erp/accounting";
import { LiveRefresh } from "@/components/realtime/live-refresh";
import { PERIOD_FIELDS, type PeriodRow } from "../shared";
import { PeriodsView, type PendingRow } from "./periods-view";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(ERP_ACCOUNTING))("Periodos y cierre") };
}

/** Periodos: un mes cerrado no acepta movimientos con su fecha. Cierra Contabilidad; reabrir lo autoriza Dirección. */
export default async function PeriodosPage() {
  const tr = await getTr(ERP_ACCOUNTING);
  const user = await getCurrentUser();
  if (!user.permissions.has("finance.accounting.read")) redirect("/erp");
  const months = lastMonths(12);
  const oldest = months[months.length - 1];
  const supabase = await createClient();
  const [periods, entries, pending] = await Promise.all([
    supabase.from("acc_periods").select(PERIOD_FIELDS).gte("period", oldest),
    supabase.from("acc_entries").select("period").gte("period", oldest).limit(20000),
    supabase.from("acc_pending").select("id, rule_code, source_label, event_date, reason").is("resolved_at", null).order("event_date").limit(500),
  ]);
  const counts: Record<string, number> = {};
  for (const e of (entries.data ?? []) as { period: string }[]) counts[e.period] = (counts[e.period] ?? 0) + 1;
  return (
    <div className="space-y-6">
      <LiveRefresh topics={["erp:accounting:all"]} delay={3000} />
      <PageHeader title={tr("Periodos y cierre")} description={tr("Un mes cerrado no acepta movimientos con su fecha. Cierra Contabilidad; reabrirlo lo autoriza Dirección y queda en la bitácora.")} />
      {periods.error && <Alert tone="danger">{tr("No se pudo cargar. Revisa que se haya corrido la migración de contabilidad.")}</Alert>}
      <PeriodsView
        months={months}
        periods={(periods.data ?? []) as PeriodRow[]}
        counts={counts}
        pending={(pending.data ?? []) as PendingRow[]}
        canClose={user.permissions.has("finance.accounting.close")}
        canReopen={user.permissions.has("finance.accounting.reopen")}
      />
    </div>
  );
}
