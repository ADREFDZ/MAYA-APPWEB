import { redirect } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import type { ApprovalRule } from "../../purchases/shared";
import { ApprovalRulesForm } from "./approval-rules-form";
import { ExpenseTypesForm } from "./expense-types-form";
import { DocumentTypesForm } from "./document-types-form";
import { FractionsForm } from "./fractions-form";
import { DOC_TYPE_SELECT, type DocType } from "../../purchases/shared";
import type { ExpenseType, TariffFraction } from "../../purchases/shared";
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
  const canDocs = canEdit || p.has("erp.purchasing.manage");
  if (!canTypes && !canDocs && !p.has("erp.purchasing.approve") && !p.has("erp.purchasing.manage") && !p.has("finance.payables.manage")) redirect("/");
  const supabase = await createClient();
  // Lo gastado hoy en lecturas (hora de León).
  const dayStart = new Date(`${new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" })}T00:00:00-06:00`).toISOString();
  const [{ data, error }, types, docTypes, docCfg, spent, fractions] = await Promise.all([
    supabase.from("purchase_approval_rules").select("min_mxn, approver_role").order("min_mxn"),
    supabase.from("import_expense_types").select("code, name, at_cost, allocation, is_active").order("position"),
    supabase.from("import_document_types").select(DOC_TYPE_SELECT).order("position"),
    supabase.from("import_document_settings").select("ai_enabled, daily_budget_usd, po_close_reminder_days, claim_reminder_days").maybeSingle(),
    supabase.from("sipl_documents").select("read_cost_usd").gte("read_at", dayStart).gt("read_cost_usd", 0),
    supabase.from("tariff_fractions").select("code, description, igi_rate, is_active").order("position").order("code"),
  ]);
  return (
    <div className="space-y-6">
      <PageHeader
        title={tr("Configuración de compras")}
        description={tr("Quién autoriza las órdenes de compra, cómo entran los gastos de importación al costo, las fracciones arancelarias y qué documentos se piden a la OC y a cada embarque.")}
      />
      {error && <Alert tone="danger">{tr("No se pudo cargar. Revisa que se haya corrido la migración 20261217220000.")}</Alert>}
      <ApprovalRulesForm initial={((data ?? []) as ApprovalRule[]).map((r) => ({ ...r, min_mxn: Number(r.min_mxn) }))} canEdit={canEdit} />
      {types.error ? (
        <Alert tone="danger">{tr("No se pudieron cargar los tipos de gasto. Revisa que se haya corrido la migración 20261217240000.")}</Alert>
      ) : (
        <ExpenseTypesForm key={((types.data ?? []) as ExpenseType[]).map((t) => `${t.code}:${t.name}:${t.is_active}`).join("|")} initial={(types.data ?? []) as ExpenseType[]} canEdit={canTypes} />
      )}
      {fractions.error ? (
        <Alert tone="danger">{tr("No se pudieron cargar las fracciones. Revisa que se haya corrido la migración 20261222090000.")}</Alert>
      ) : (
        <FractionsForm key={((fractions.data ?? []) as TariffFraction[]).map((f) => `${f.code}:${f.igi_rate}:${f.is_active}:${f.description}`).join("|")} initial={(fractions.data ?? []) as TariffFraction[]} canEdit={canTypes || canDocs} />
      )}
      {docTypes.error ? (
        <Alert tone="danger">{tr("No se pudieron cargar los documentos de compras. Revisa que se haya corrido la migración 20261221090000.")}</Alert>
      ) : (
        <DocumentTypesForm
          key={((docTypes.data ?? []) as DocType[]).map((t) => `${t.code}:${t.name}:${t.is_active}:${t.required}`).join("|")}
          initial={(docTypes.data ?? []) as DocType[]}
          settings={{ ai_enabled: docCfg.data?.ai_enabled ?? true, daily_budget_usd: Number(docCfg.data?.daily_budget_usd ?? 5), po_close_reminder_days: Number(docCfg.data?.po_close_reminder_days ?? 15), claim_reminder_days: Number(docCfg.data?.claim_reminder_days ?? 7) }}
          spentToday={((spent.data ?? []) as { read_cost_usd: number }[]).reduce((t, r) => t + Number(r.read_cost_usd), 0)}
          canEdit={canDocs}
        />
      )}
    </div>
  );
}
