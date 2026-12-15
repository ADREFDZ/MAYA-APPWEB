import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";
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
  const supabase = await createClient();
  const { data, error } = await supabase.from("acc_accounts").select(ACCOUNT_FIELDS).order("code").limit(2000);
  return (
    <div className="space-y-6">
      <PageHeader title={tr("Catálogo de cuentas")} description={tr("Las cuentas que usan las pólizas. Solo las que aceptan movimientos se pueden elegir en una regla o póliza.")} />
      {error && <Alert tone="danger">{tr("No se pudo cargar. Revisa que se haya corrido la migración de contabilidad.")}</Alert>}
      <AccountsView initial={(data ?? []) as AccountRow[]} canEdit={user.permissions.has("finance.accounting.manage")} />
    </div>
  );
}
