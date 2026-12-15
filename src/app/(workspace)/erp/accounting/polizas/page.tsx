import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";
import { lastMonths, monthKey, monthRange } from "@/lib/erp/accounting";
import { ENTRY_FIELDS, type EntryRow } from "../shared";
import { EntriesView, type AccountName } from "./entries-view";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(ERP_ACCOUNTING))("Pólizas") };
}

/** Pólizas del mes. Se generan solas con cada movimiento; no se editan: se corrigen con su póliza inversa. */
export default async function PolizasPage({ searchParams }: { searchParams: Promise<{ mes?: string }> }) {
  const tr = await getTr(ERP_ACCOUNTING);
  const user = await getCurrentUser();
  if (!user.permissions.has("finance.accounting.read")) redirect("/erp");
  const { mes } = await searchParams;
  const month = typeof mes === "string" && /^\d{4}-\d{2}-01$/.test(mes) ? mes : monthKey(new Date());
  const [from, to] = monthRange(month);
  const supabase = await createClient();
  const [entries, accounts, pending, period] = await Promise.all([
    supabase.from("acc_entries").select(ENTRY_FIELDS).gte("entry_date", from).lt("entry_date", to).order("entry_date", { ascending: false }).order("folio", { ascending: false }).limit(2000),
    supabase.from("acc_accounts").select("code, name, accepts_entries, is_active").order("code").limit(2000),
    supabase.from("acc_pending").select("id", { count: "exact", head: true }).is("resolved_at", null).gte("event_date", from).lt("event_date", to),
    supabase.from("acc_periods").select("status").eq("period", month).maybeSingle(),
  ]);
  return (
    <div className="space-y-6">
      <PageHeader title={tr("Pólizas")} description={tr("Se generan solas con cada movimiento. No se editan: se corrigen con su póliza inversa.")} />
      {entries.error && <Alert tone="danger">{tr("No se pudo cargar. Revisa que se haya corrido la migración de contabilidad.")}</Alert>}
      <EntriesView
        key={month}
        month={month}
        months={lastMonths(12)}
        initial={(entries.data ?? []) as EntryRow[]}
        accounts={(accounts.data ?? []) as AccountName[]}
        pendingCount={pending.count ?? 0}
        closed={(period.data as { status?: string } | null)?.status === "cerrado"}
        canEdit={user.permissions.has("finance.accounting.manage")}
      />
    </div>
  );
}
