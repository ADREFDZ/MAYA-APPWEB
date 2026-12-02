import { createClient } from "@/lib/supabase/server";

/** Catálogos que usa el formulario de cliente (tipos, ubicaciones, condiciones, IVA, vendedores, clientes padre). */
export async function loadCustomerFormOptions() {
  const supabase = await createClient();
  const [types, branches, terms, taxes, people, team, parents] = await Promise.all([
    supabase.from("account_types").select("id, name").eq("is_active", true).order("name"),
    supabase.from("branches").select("id, code, name").order("code"),
    supabase.from("payment_terms").select("code, name").eq("is_active", true).order("position"),
    supabase.from("tax_rates").select("code, name").eq("is_active", true).order("code"),
    supabase.rpc("crm_people"),
    supabase.from("crm_sales_team").select("user_id").eq("is_active", true),
    supabase.from("accounts").select("id, legal_name, trade_name").eq("is_customer", true).eq("is_active", true).order("legal_name").limit(5000),
  ]);
  const peopleList = (people.data ?? []) as { id: string; name: string }[];
  const teamIds = new Set(((team.data ?? []) as { user_id: string }[]).map((x) => x.user_id));
  return {
    types: (types.data ?? []) as { id: string; name: string }[],
    branches: ((branches.data ?? []) as { id: string; code: string; name: string | null }[]).map((b) => ({ ...b, name: b.name ?? b.code })),
    terms: (terms.data ?? []) as { code: string; name: string }[],
    taxes: (taxes.data ?? []) as { code: string; name: string }[],
    sellers: teamIds.size ? peopleList.filter((x) => teamIds.has(x.id)) : peopleList,
    people: peopleList,
    parents: ((parents.data ?? []) as { id: string; legal_name: string; trade_name: string | null }[]).map((a) => ({ id: a.id, name: a.trade_name || a.legal_name })),
  };
}
