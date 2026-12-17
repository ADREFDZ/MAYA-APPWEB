import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { loadCustomerFormOptions } from "../../form-data";
import { CustomerForm } from "../../customer-form";
import { CUSTOMER_SELECT, pickAddress, type Address, type CustomerRow } from "../../shared";
import { getTr } from "@/lib/i18n/server";
import { ERP_LISTS } from "@/lib/i18n/phrases/erp-lists";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Editar cliente") };
}

export default async function EditarClientePage({ params }: { params: Promise<{ id: string }> }) {
  const tr = await getTr(ERP_LISTS);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await getCurrentUser();
  const supabase = await createClient();
  const [{ data }, addresses, opts] = await Promise.all([
    supabase.from("accounts").select(CUSTOMER_SELECT).eq("id", id).maybeSingle(),
    supabase.from("addresses").select("id, kind, label, street, ext_number, int_number, neighborhood, city, state, postal_code, country, is_default, is_active").eq("account_id", id),
    loadCustomerFormOptions(),
  ]);
  if (!data) notFound();
  const c = data as unknown as CustomerRow;
  const list = (addresses.data ?? []) as Address[];
  return (
    <div className="space-y-5">
      <PageHeader back={{ href: `/erp/lists/clientes/${c.id}`, label: c.trade_name || c.legal_name }} title={tr("Editar cliente")} lead={c.trade_name || c.legal_name} />
      <CustomerForm
        initial={c}
        billing={pickAddress(list, "fiscal")}
        shipping={pickAddress(list, "entrega")}
        {...opts}
        userId={user.id}
        canCredit={user.permissions.has("finance.credit.manage")}
        canReassign={user.permissions.has("crm.accounts.reassign")}
      />
    </div>
  );
}
