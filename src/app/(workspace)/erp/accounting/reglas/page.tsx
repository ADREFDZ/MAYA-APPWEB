import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";
import { RULE_FIELDS, RULE_LINE_FIELDS, type RuleLineRow, type RuleRow } from "../shared";
import { RulesView, type AccountOption } from "./rules-view";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(ERP_ACCOUNTING))("Reglas de póliza") };
}

/** Reglas de póliza: qué cuentas se cargan y abonan en cada movimiento. Las ajusta y valida el contador. */
export default async function ReglasPage({ searchParams }: { searchParams: Promise<{ regla?: string }> }) {
  const tr = await getTr(ERP_ACCOUNTING);
  const user = await getCurrentUser();
  if (!user.permissions.has("finance.accounting.read")) redirect("/erp");
  const supabase = await createClient();
  const [rules, lines, accounts, settings, { regla }] = await Promise.all([
    supabase.from("acc_rules").select(RULE_FIELDS).order("position"),
    supabase.from("acc_rule_lines").select(RULE_LINE_FIELDS).order("position"),
    supabase.from("acc_accounts").select("code, name, currency_code").eq("accepts_entries", true).eq("is_active", true).order("code").limit(2000),
    supabase.from("acc_settings").select("strict_mode").maybeSingle(),
    searchParams,
  ]);
  return (
    <div className="space-y-6">
      <PageHeader title={tr("Reglas de póliza")} description={tr("Qué cuentas se cargan y abonan en cada movimiento. Un cambio aplica de hoy en adelante; lo ya registrado no se toca.")} />
      {rules.error && <Alert tone="danger">{tr("No se pudo cargar. Revisa que se haya corrido la migración de contabilidad.")}</Alert>}
      <RulesView
        rules={(rules.data ?? []) as RuleRow[]}
        lines={(lines.data ?? []) as RuleLineRow[]}
        accounts={(accounts.data ?? []) as AccountOption[]}
        strict={Boolean((settings.data as { strict_mode?: boolean } | null)?.strict_mode)}
        canEdit={user.permissions.has("finance.accounting.manage")}
        initialCode={typeof regla === "string" && /^[A-Z][0-9]{1,2}$/.test(regla) ? regla : null}
      />
    </div>
  );
}
