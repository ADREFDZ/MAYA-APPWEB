import type { createClient } from "@/lib/supabase/server";
import { loadEditorData, type EditorData } from "../ordenes/editor-data";
import type { ExpenseType } from "../shared";

export type BillEditorData = EditorData & {
  terms: { code: string; name: string; days: number | null }[];
  sipls: { id: string; label: string }[];
  expenseTypes: ExpenseType[];
};

/** Catálogos del editor de factura de gasto (proveedores, almacenes, impuestos, condiciones y SIPL vigentes). */
export async function loadBillEditorData(supabase: Awaited<ReturnType<typeof createClient>>): Promise<BillEditorData> {
  const [base, terms, sipls, types] = await Promise.all([
    loadEditorData(supabase),
    supabase.from("payment_terms").select("code, name, days, applies_to").eq("is_active", true).order("position"),
    supabase.from("supplier_invoices").select("id, folio, container_number, accounts(legal_name, trade_name)").neq("status", "cancelada").order("created_at", { ascending: false }).limit(500),
    supabase.from("import_expense_types").select("code, name, at_cost, allocation, is_active").order("position"),
  ]);
  return {
    ...base,
    expenseTypes: (types.data ?? []) as ExpenseType[],
    terms: ((terms.data ?? []) as { code: string; name: string; days: number | null; applies_to: string | null }[]).filter((t) => t.applies_to !== "clientes").map((t) => ({ code: t.code, name: t.name, days: t.days })),
    sipls: ((sipls.data ?? []) as unknown as { id: string; folio: string; container_number: string | null; accounts: { legal_name: string; trade_name: string | null } | null }[]).map((s) => ({
      id: s.id,
      label: `SIPL ${s.folio}${s.accounts ? ` · ${s.accounts.trade_name || s.accounts.legal_name}` : ""}${s.container_number ? ` · ${s.container_number}` : ""}`,
    })),
  };
}
