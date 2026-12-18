import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { SIPL_SELECT, canManageBills, supplierName, type SiplRow } from "../../../shared";
import { gatherExpenseAccount } from "./data";
import { ExpenseAccountView } from "./expense-account-view";
import { getTr } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Registrar cuenta de gastos") };
}

/** Cuenta de gastos del agente aduanal (ADR-118): se sube el ZIP, se revisa y se registra en una sola operación. */
export default async function CuentaGastosPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await getCurrentUser();
  const p = user.permissions;
  if (!canManageBills(p)) redirect(`/erp/purchases/sipl/${id}`);
  const supabase = await createClient();
  const [sipl, types, cfg, branches] = await Promise.all([
    supabase.from("supplier_invoices").select(SIPL_SELECT).eq("id", id).maybeSingle(),
    supabase.from("import_expense_types").select("code, name, at_cost").eq("is_active", true).order("position"),
    supabase.from("import_document_settings").select("ai_enabled").maybeSingle(),
    supabase.from("branches").select("rfc").not("rfc", "is", null),
  ]);
  if (!sipl.data) notFound();
  const s = sipl.data as unknown as SiplRow;
  if (s.status === "cancelada") redirect(`/erp/purchases/sipl/${id}`);
  const data = await gatherExpenseAccount(supabase, id);
  return (
    <ExpenseAccountView
      sipl={{
        id: s.id,
        folio: s.folio,
        supplier: supplierName(s.accounts),
        po: s.purchase_orders?.folio ?? null,
        containers: s.container_number,
        bl: s.bl_number,
        pedimento: s.pedimento_number,
      }}
      initial={data}
      expenseTypes={((types.data ?? []) as { code: string; name: string; at_cost: boolean }[]).filter((t) => t.at_cost)}
      mayaRfcs={((branches.data ?? []) as { rfc: string }[]).map((b) => b.rfc.toUpperCase())}
      aiEnabled={cfg.data?.ai_enabled !== false}
      canPay={p.has("finance.payables.manage")}
      canDocs={p.has("erp.purchasing.manage") || p.has("erp.landed_cost.manage")}
    />
  );
}
