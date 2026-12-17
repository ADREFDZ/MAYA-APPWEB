import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { CUSTOMER_LIST_SELECT, type CustomerListRow } from "./shared";
import { CustomersView } from "./customers-view";
import { getTr } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Clientes") };
}

/** Clientes (Customers de SPS) con el molde «Lista». ?falta=fiscales abre los que no tienen datos para facturar. */
export default async function ClientesPage({ searchParams }: { searchParams: Promise<{ falta?: string }> }) {
  const [{ falta }, user] = await Promise.all([searchParams, getCurrentUser()]);
  const p = user.permissions;
  if (!p.has("crm.accounts.read_all") && !p.has("crm.accounts.read_own")) redirect("/");
  const supabase = await createClient();
  const [customers, people, terms] = await Promise.all([
    supabase.from("accounts").select(CUSTOMER_LIST_SELECT).eq("is_customer", true).order("legal_name").limit(5000),
    supabase.rpc("crm_people"),
    supabase.from("payment_terms").select("code, name"),
  ]);
  return (
    <CustomersView
      initialRows={(customers.data ?? []) as unknown as CustomerListRow[]}
      people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
      terms={Object.fromEntries(((terms.data ?? []) as { code: string; name: string }[]).map((t) => [t.code, t.name]))}
      userId={user.id}
      topic={p.has("crm.accounts.read_all") ? "crm:accounts:all" : `crm:accounts:owner:${user.id}`}
      canCreate={p.has("crm.accounts.create")}
      initialMissing={falta === "fiscales" ? "fiscales" : ""}
      loadError={!!customers.error}
    />
  );
}
