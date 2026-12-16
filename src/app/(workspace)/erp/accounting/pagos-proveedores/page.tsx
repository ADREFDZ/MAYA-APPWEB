import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { Alert, ButtonLink, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import { TITLES } from "@/lib/i18n/phrases/titles";
import { PAYMENT_SELECT, canManagePayments, canReadPayments, type PaymentRow } from "./shared";
import { PaymentsView } from "./payments-view";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Pagos a proveedores") };
}

/** Pagos a proveedores (Payments de SPS). Lo no aplicado a una factura es anticipo y está ligado a su OC o SIPL. */
export default async function PagosProveedoresPage({ searchParams }: { searchParams: Promise<{ filtro?: string }> }) {
  const tr = await getTr(ERP_PURCHASES);
  const user = await getCurrentUser();
  if (!canReadPayments(user.permissions)) redirect("/erp");
  const { filtro } = await searchParams;
  const supabase = await createClient();
  const { data, error } = await supabase.from("supplier_payments").select(PAYMENT_SELECT).order("paid_on", { ascending: false }).order("folio", { ascending: false }).limit(2000);
  return (
    <div className="space-y-5">
      <PageHeader
        title={tr("Pagos a proveedores")}
        description={tr("Registra lo que ya salió del banco. Lo que no se aplica a una factura queda como anticipo, ligado a su OC o SIPL.")}
        actions={canManagePayments(user.permissions) ? <ButtonLink href="/erp/accounting/pagos-proveedores/nuevo" size="sm">{tr("Nuevo pago")}</ButtonLink> : undefined}
      />
      {error && <Alert tone="danger">{tr("No se pudieron cargar los pagos. Revisa que se haya corrido la migración 20261217230000.")}</Alert>}
      <PaymentsView initialRows={(data ?? []) as unknown as PaymentRow[]} initialTab={filtro === "anticipos" ? "anticipos" : "todos"} />
    </div>
  );
}
