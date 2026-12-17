import { redirect } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getLocale } from "@/lib/i18n/server";
import { CUSTOMER_LIST_SELECT, type CustomerListRow } from "./shared";
import { CustomersView } from "./customers-view";
import { getTr } from "@/lib/i18n/server";
import { ERP_LISTS } from "@/lib/i18n/phrases/erp-lists";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Clientes") };
}

/** Lists → Customers de SPS: búsqueda por nombre, código o contacto, tipo, dirección, teléfono, ubicación y estado. */
export default async function ClientesPage({ searchParams }: { searchParams: Promise<{ falta?: string }> }) {
  const { falta } = await searchParams;
  const tr = await getTr(ERP_LISTS);
  const [user, locale] = await Promise.all([getCurrentUser(), getLocale()]);
  const p = user.permissions;
  if (!p.has("crm.accounts.read_all") && !p.has("crm.accounts.read_own")) redirect("/");
  const supabase = await createClient();
  const [customers, types, branches, people, terms] = await Promise.all([
    supabase.from("accounts").select(CUSTOMER_LIST_SELECT).eq("is_customer", true).order("legal_name").limit(5000),
    supabase.from("account_types").select("id, name").eq("is_active", true).order("name"),
    supabase.from("branches").select("id, code").order("code"),
    supabase.rpc("crm_people"),
    supabase.from("payment_terms").select("code, name"),
  ]);
  return (
    <div className="space-y-5">
      <PageHeader title={locale === "en" ? "Customers" : "Clientes"} />
      {customers.error && <Alert tone="danger">{tr("No se pudieron cargar los clientes. Si es la primera vez, falta correr la migración de clientes.")}</Alert>}
      <CustomersView
        initialRows={(customers.data ?? []) as unknown as CustomerListRow[]}
        types={(types.data ?? []) as { id: string; name: string }[]}
        branches={(branches.data ?? []) as { id: string; code: string }[]}
        people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
        terms={Object.fromEntries(((terms.data ?? []) as { code: string; name: string }[]).map((t) => [t.code, t.name]))}
        userId={user.id}
        topic={p.has("crm.accounts.read_all") ? "crm:accounts:all" : `crm:accounts:owner:${user.id}`}
        canCreate={p.has("crm.accounts.create")}
        initialFiscal={falta === "fiscales"}
      />
    </div>
  );
}
