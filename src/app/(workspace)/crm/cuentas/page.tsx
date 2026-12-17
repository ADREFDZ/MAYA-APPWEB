import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { CRM_PAGES } from "@/lib/i18n/phrases/crm-pages";
import { CUSTOMER_LIST_SELECT, type CustomerListRow } from "@/app/(workspace)/erp/lists/clientes/shared";
import { CustomersView } from "@/app/(workspace)/erp/lists/clientes/customers-view";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(CRM_PAGES))("Cuentas") };
}

/**
 * Cuentas del CRM (ADR-111): la misma lista que ERP › Clientes con todas las cuentas (clientes, especificadores y
 * proveedores) y un filtro de rol. Cada cuenta abre la misma ficha que el cliente en el ERP.
 */
export default async function CuentasPage() {
  const user = await getCurrentUser();
  const p = user.permissions;
  if (!p.has("crm.accounts.read_all") && !p.has("crm.accounts.read_own")) redirect("/crm");
  const supabase = await createClient();
  const [accounts, people, terms] = await Promise.all([
    supabase.from("accounts").select(CUSTOMER_LIST_SELECT).order("legal_name").limit(5000),
    supabase.rpc("crm_people"),
    supabase.from("payment_terms").select("code, name"),
  ]);
  return (
    <CustomersView
      mode="cuentas"
      initialRows={(accounts.data ?? []) as unknown as CustomerListRow[]}
      people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
      terms={Object.fromEntries(((terms.data ?? []) as { code: string; name: string }[]).map((t) => [t.code, t.name]))}
      userId={user.id}
      topic={p.has("crm.accounts.read_all") ? "crm:accounts:all" : `crm:accounts:owner:${user.id}`}
      canCreate={p.has("crm.accounts.create")}
      loadError={!!accounts.error}
    />
  );
}
