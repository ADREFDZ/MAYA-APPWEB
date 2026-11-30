import { PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { AccountForm } from "./account-form";

export const metadata = { title: "Nueva cuenta" };

export default async function NuevaCuentaPage() {
  const supabase = await createClient();
  const { data: types } = await supabase.from("account_types").select("id, name").eq("is_active", true).order("name");
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="CRM · Cuentas" title="Nueva cuenta" description="Un solo registro por cliente o proveedor, aunque compre en varias monedas." />
      <AccountForm types={types ?? []} />
    </div>
  );
}
