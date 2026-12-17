import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { getCurrentUser } from "@/lib/session";
import { loadCustomerFormOptions } from "../form-data";
import { CustomerForm } from "../customer-form";
import { getTr } from "@/lib/i18n/server";
import { ERP_LISTS } from "@/lib/i18n/phrases/erp-lists";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Nuevo cliente") };
}

/** New Customer de SPS. */
export default async function NuevoClientePage() {
  const tr = await getTr(ERP_LISTS);
  const user = await getCurrentUser();
  if (!user.permissions.has("crm.accounts.create")) redirect("/erp/lists/clientes");
  const opts = await loadCustomerFormOptions();
  return (
    <div className="space-y-5">
      <PageHeader title={tr("Nuevo cliente")} lead={tr("Solo el nombre es obligatorio; los datos fiscales hacen falta para facturar.")} />
      <CustomerForm
        initial={null}
        billing={null}
        shipping={null}
        {...opts}
        userId={user.id}
        canCredit={user.permissions.has("finance.credit.manage")}
        canReassign={user.permissions.has("crm.accounts.reassign")}
      />
    </div>
  );
}
