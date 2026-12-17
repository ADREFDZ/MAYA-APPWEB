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
  return <NewAccountPage space="erp" />;
}

/** Alta de cliente (ERP) o de cuenta (CRM, ADR-111): el mismo formulario con su título. */
export async function NewAccountPage({ space }: { space: "erp" | "crm" }) {
  const tr = await getTr(ERP_LISTS);
  const user = await getCurrentUser();
  if (!user.permissions.has("crm.accounts.create")) redirect(space === "crm" ? "/crm/cuentas" : "/erp/lists/clientes");
  const opts = await loadCustomerFormOptions();
  return (
    <div className="space-y-5">
      <PageHeader
        back={{ href: "/erp/lists/clientes", label: space === "crm" ? tr("Cuentas") : tr("Clientes") }}
        title={space === "crm" ? tr("Nueva cuenta") : tr("Nuevo cliente")}
        lead={space === "crm" ? tr("Un solo registro por empresa o persona, aunque compre en varias monedas. Solo el nombre es obligatorio.") : tr("Solo el nombre es obligatorio; los datos fiscales hacen falta para facturar.")}
      />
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
