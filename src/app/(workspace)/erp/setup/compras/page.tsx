import { redirect } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import type { ApprovalRule } from "../../purchases/shared";
import { ApprovalRulesForm } from "./approval-rules-form";
import { getTr } from "@/lib/i18n/server";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Autorización de compras") };
}

/** Configuración → Compras: quién autoriza cada OC según su total en pesos. */
export default async function ComprasSetupPage() {
  const tr = await getTr(ERP_PURCHASES);
  const user = await getCurrentUser();
  const p = user.permissions;
  const canEdit = p.has("erp.config.manage") || p.has("admin.config.manage");
  if (!canEdit && !p.has("erp.purchasing.approve") && !p.has("erp.purchasing.manage")) redirect("/");
  const supabase = await createClient();
  const { data, error } = await supabase.from("purchase_approval_rules").select("min_mxn, approver_role").order("min_mxn");
  return (
    <div className="space-y-6">
      <PageHeader
        title={tr("Autorización de compras")}
        description={tr("Quién autoriza cada orden de compra según su total en pesos (las OC en dólares o euros se convierten con su tipo de cambio). Dirección puede autorizar cualquiera.")}
      />
      {error && <Alert tone="danger">{tr("No se pudo cargar. Revisa que se haya corrido la migración 20261217220000.")}</Alert>}
      <ApprovalRulesForm initial={((data ?? []) as ApprovalRule[]).map((r) => ({ ...r, min_mxn: Number(r.min_mxn) }))} canEdit={canEdit} />
    </div>
  );
}
