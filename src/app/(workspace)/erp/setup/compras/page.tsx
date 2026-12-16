import { redirect } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import type { ApprovalRule } from "../../purchases/shared";
import { ApprovalRulesForm } from "./approval-rules-form";
import { ExpenseTypesForm } from "./expense-types-form";
import type { ExpenseType } from "../../purchases/shared";
import { getTr } from "@/lib/i18n/server";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Configuración de compras") };
}

/** Configuración → Compras: quién autoriza cada OC según su total en pesos. */
export default async function ComprasSetupPage() {
  const tr = await getTr(ERP_PURCHASES);
  const user = await getCurrentUser();
  const p = user.permissions;
  const canEdit = p.has("erp.config.manage") || p.has("admin.config.manage");
  const canTypes = canEdit || p.has("erp.landed_cost.manage");
  if (!canTypes && !p.has("erp.purchasing.approve") && !p.has("erp.purchasing.manage") && !p.has("finance.payables.manage")) redirect("/");
  const supabase = await createClient();
  const [{ data, error }, types] = await Promise.all([
    supabase.from("purchase_approval_rules").select("min_mxn, approver_role").order("min_mxn"),
    supabase.from("import_expense_types").select("code, name, at_cost, allocation, is_active").order("position"),
  ]);
  return (
    <div className="space-y-6">
      <PageHeader
        title={tr("Configuración de compras")}
        description={tr("Quién autoriza las órdenes de compra y cómo entran los gastos de importación al costo de las placas.")}
      />
      {error && <Alert tone="danger">{tr("No se pudo cargar. Revisa que se haya corrido la migración 20261217220000.")}</Alert>}
      <ApprovalRulesForm initial={((data ?? []) as ApprovalRule[]).map((r) => ({ ...r, min_mxn: Number(r.min_mxn) }))} canEdit={canEdit} />
      {types.error ? (
        <Alert tone="danger">{tr("No se pudieron cargar los tipos de gasto. Revisa que se haya corrido la migración 20261217240000.")}</Alert>
      ) : (
        <ExpenseTypesForm key={((types.data ?? []) as ExpenseType[]).map((t) => `${t.code}:${t.name}:${t.is_active}`).join("|")} initial={(types.data ?? []) as ExpenseType[]} canEdit={canTypes} />
      )}
    </div>
  );
}
