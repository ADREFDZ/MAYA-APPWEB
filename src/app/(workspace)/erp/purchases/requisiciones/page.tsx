import { redirect } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { loadEditorData } from "../ordenes/editor-data";
import { PURCHASING_PERMS, REQ_SELECT, type ReqRow } from "../shared";
import { ReqsView } from "./reqs-view";
import { getTr } from "@/lib/i18n/server";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Requisiciones") };
}

/** Requisiciones de compra: lo que hay que comprar. Las de pedidos se crean solas; Compras arma la OC con varias. */
export default async function RequisicionesPage() {
  const tr = await getTr(ERP_PURCHASES);
  const user = await getCurrentUser();
  const p = user.permissions;
  if (!PURCHASING_PERMS.some((x) => p.has(x))) redirect("/");
  const canCreate = p.has("erp.purchasing.manage") || p.has("erp.purchasing.approve");
  const supabase = await createClient();
  const [reqs, people, data] = await Promise.all([
    supabase.from("purchase_requisitions").select(REQ_SELECT).order("created_at", { ascending: false }).limit(2000),
    supabase.rpc("crm_people"),
    canCreate ? loadEditorData(supabase) : Promise.resolve(null),
  ]);
  return (
    <div className="space-y-5">
      <PageHeader
        title={tr("Requisiciones")}
        description={tr("Lo que hay que comprar. Se crean solas al confirmar un pedido con material sobre pedido; Gerencia de ventas y Compras crean las de reposición.")}
      />
      {reqs.error && <Alert tone="danger">{tr("No se pudieron cargar las requisiciones. Revisa que se haya corrido la migración 20261217220000.")}</Alert>}
      <ReqsView
        initialRows={(reqs.data ?? []) as unknown as ReqRow[]}
        people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
        canCreate={canCreate}
        canBuy={p.has("erp.purchasing.manage")}
        products={data?.products ?? []}
        suppliers={(data?.suppliers ?? []).filter((s) => s.kind !== "servicios")}
      />
    </div>
  );
}
