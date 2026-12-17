import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { loadEditorData } from "../ordenes/editor-data";
import { PURCHASING_PERMS, REQ_SELECT, type ReqRow } from "../shared";
import { ReqsView } from "./reqs-view";
import { getTr } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Requisiciones") };
}

/** Requisiciones de compra: lo que hay que comprar. Las de pedidos se crean solas; Compras arma la OC con varias. */
export default async function RequisicionesPage() {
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
    <ReqsView
      initialRows={(reqs.data ?? []) as unknown as ReqRow[]}
      people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
      canCreate={canCreate}
      canBuy={p.has("erp.purchasing.manage")}
      products={data?.products ?? []}
      suppliers={(data?.suppliers ?? []).filter((s) => s.kind !== "servicios")}
      loadError={!!reqs.error}
    />
  );
}
