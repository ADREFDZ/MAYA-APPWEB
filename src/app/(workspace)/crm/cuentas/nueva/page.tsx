import { PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { AccountForm } from "./account-form";
import { getTr } from "@/lib/i18n/server";
import { CRM_ACCOUNTS } from "@/lib/i18n/phrases/crm-accounts";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Nueva cuenta") };
}

export default async function NuevaCuentaPage() {
  const tr = await getTr(CRM_ACCOUNTS);
  const supabase = await createClient();
  const { data: types } = await supabase.from("account_types").select("id, name").eq("is_active", true).order("name");
  return (
    <div className="space-y-6">
      <PageHeader eyebrow={tr("CRM · Cuentas")} title={tr("Nueva cuenta")} description={tr("Un solo registro por cliente o proveedor, aunque compre en varias monedas.")} />
      <AccountForm types={types ?? []} />
    </div>
  );
}
