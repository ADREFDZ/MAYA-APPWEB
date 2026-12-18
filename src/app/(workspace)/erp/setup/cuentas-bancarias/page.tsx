import { redirect } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { BanksView, type BankRow, type LedgerOption } from "./banks-view";
import { getTr } from "@/lib/i18n/server";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Cuentas bancarias") };
}

/** Cuentas bancarias de MAYA (ADR-075): fuente única para documentos impresos, cobros, pagos y pólizas. */
export default async function CuentasBancariasPage() {
  const tr = await getTr(ERP_SALES);
  const user = await getCurrentUser();
  const p = user.permissions;
  const canEdit = p.has("erp.config.manage") || p.has("admin.config.manage") || p.has("finance.payables.manage");
  if (!canEdit && !p.has("finance.read") && !p.has("erp.orders.read")) redirect("/");
  const supabase = await createClient();
  // Cuentas de banco del catálogo contable (sin permiso de contabilidad llega vacío y se escribe a mano).
  const ledger = await supabase.from("acc_accounts").select("code, name").eq("link_kind", "banco").eq("accepts_entries", true).eq("is_active", true).order("code");
  const { data, error } = await supabase.from("bank_accounts").select("id, bank_name, currency_code, account_number, clabe, ledger_account, show_on_documents, position, notes, is_active, kind, statement_format").order("is_active", { ascending: false }).order("position").order("bank_name");
  return (
    <div className="space-y-6">
      <PageHeader title={tr("Cuentas bancarias")} description={tr("Se dan de alta una vez y de aquí las toman la cotización y el pedido impresos; después, cobros, pagos y pólizas.")} />
      {error && <Alert tone="danger">{tr("No se pudieron cargar. Revisa que se haya corrido la migración 20261210160000.")}</Alert>}
      <BanksView initial={(data ?? []) as BankRow[]} canEdit={canEdit} ledger={(ledger.data ?? []) as LedgerOption[]} />
    </div>
  );
}
