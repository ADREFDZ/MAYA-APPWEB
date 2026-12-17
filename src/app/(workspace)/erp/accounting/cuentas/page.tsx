import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";
import { monthKey, monthRange } from "@/lib/erp/accounting";
import { ACCOUNT_FIELDS, type AccountRow } from "../shared";
import { AccountsView } from "./accounts-view";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(ERP_ACCOUNTING))("Catálogo de cuentas") };
}

/** Catálogo de cuentas (arranca con el de SPS). Lo cambia quien tiene finance.accounting.manage. */
export default async function CuentasPage() {
  const tr = await getTr(ERP_ACCOUNTING);
  const user = await getCurrentUser();
  if (!user.permissions.has("finance.accounting.read")) redirect("/erp");
  const [from, to] = monthRange(monthKey(new Date()));
  const supabase = await createClient();
  const [accounts, ruleLines, monthLines] = await Promise.all([
    supabase.from("acc_accounts").select(ACCOUNT_FIELDS).order("code").limit(2000),
    supabase.from("acc_rule_lines").select("rule_code, account_code, account_code_usd"),
    supabase.from("acc_entry_lines").select("account_code, acc_entries!inner(entry_date)").gte("acc_entries.entry_date", from).lt("acc_entries.entry_date", to).limit(20000),
  ]);
  const usedBy: Record<string, string[]> = {};
  for (const l of (ruleLines.data ?? []) as { rule_code: string; account_code: string; account_code_usd: string | null }[]) {
    for (const [c, usd] of [[l.account_code, false], [l.account_code_usd, true]] as const) {
      if (!c) continue;
      const tag = usd ? `${l.rule_code} (USD)` : l.rule_code;
      const list = (usedBy[c] ??= []);
      if (!list.includes(tag)) list.push(tag);
    }
  }
  const monthCount: Record<string, number> = {};
  for (const l of (monthLines.data ?? []) as { account_code: string }[]) monthCount[l.account_code] = (monthCount[l.account_code] ?? 0) + 1;
  return (
    <div className="space-y-6">
      <PageHeader title={tr("Catálogo de cuentas")} description={tr("Las cuentas que usan las pólizas. Solo las que aceptan movimientos se pueden elegir en una regla o póliza.")} />
      {accounts.error && <Alert tone="danger">{tr("No se pudo cargar. Revisa que se haya corrido la migración de contabilidad.")}</Alert>}
      <AccountsView initial={(accounts.data ?? []) as AccountRow[]} usedBy={usedBy} monthCount={monthCount} canEdit={user.permissions.has("finance.accounting.manage")} />
    </div>
  );
}
