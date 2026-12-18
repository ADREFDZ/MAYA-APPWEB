import { redirect } from "next/navigation";
import { Alert } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { loadEditorData } from "../editor-data";
import { PoEditor } from "../po-editor";
import { REQ_SELECT, reqPending, type PoLine, type ReqRow } from "../../shared";
import { getTr } from "@/lib/i18n/server";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Nueva orden de compra") };
}

/**
 * Nueva OC. Con ?req=id,id llega desde Requisiciones: un renglón por requisición con lo que falta por pedir.
 * Con ?proveedor=id llega desde la ficha del proveedor, ya elegido.
 */
export default async function NuevaOcPage({ searchParams }: { searchParams: Promise<{ req?: string; proveedor?: string }> }) {
  const tr = await getTr(ERP_PURCHASES);
  const user = await getCurrentUser();
  if (!user.permissions.has("erp.purchasing.manage")) redirect("/erp/purchases/ordenes");
  const sp = await searchParams;
  const ids = (sp.req ?? "").split(",").filter((x) => /^[0-9a-f-]{36}$/.test(x)).slice(0, 50);
  const supabase = await createClient();
  const [data, reqs] = await Promise.all([
    loadEditorData(supabase, user.permissions.has("erp.catalog.manage")),
    ids.length ? supabase.from("purchase_requisitions").select(REQ_SELECT).in("id", ids).eq("status", "por_comprar").order("folio") : Promise.resolve({ data: [] }),
  ]);
  const rows = (reqs.data ?? []) as unknown as ReqRow[];
  const products = new Map(data.products.map((p) => [p.id, p]));
  const lines: PoLine[] = rows.map((r, i) => {
    const p = r.product_id ? products.get(r.product_id) : null;
    return {
      id: "", position: (i + 1) * 10, line_kind: "producto", product_id: r.product_id, description: p?.name ?? r.description,
      unit_code: p?.unit_code ?? r.unit_code, qty: reqPending(r), unit_cost: 0, line_total: 0, sales_order_line_id: r.sales_order_line_id,
      eta: null, notes: r.notes, requisition_id: r.id, products: p ? { sku: p.sku, name: p.name } : null,
      purchase_requisitions: { folio: r.folio, source: r.source, sales_orders: r.sales_orders ? { folio: r.sales_orders.folio } : null },
    };
  });
  // Proveedor sugerido solo si todas las requisiciones traen el mismo.
  const suppliers = new Set(rows.map((r) => r.supplier_id));
  const fromReqs = suppliers.size === 1 ? [...suppliers][0] : null;
  const supplier = fromReqs ?? (data.suppliers.some((x) => x.id === sp.proveedor) ? sp.proveedor! : null);
  return (
    <div className="space-y-4">
      {ids.length > 0 && rows.length < ids.length && <Alert tone="warning">{tr("Algunas requisiciones ya no están por comprar y no se agregaron.")}</Alert>}
      <PoEditor po={null} lines={lines} data={data} initialSupplierId={supplier} />
    </div>
  );
}
