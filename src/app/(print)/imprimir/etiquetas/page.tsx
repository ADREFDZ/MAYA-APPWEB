import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { PRODUCT_TYPE_LABEL, formatDims, formatQty, type ProductType } from "@/lib/erp/inventory";
import { LabelSheet, type LabelData } from "./label-sheet";

export const metadata = { title: "Etiquetas de placas" };
const UUID = /^[0-9a-f-]{36}$/;

/**
 * Etiquetas por placa (como las de SPS): tipo, nombre, serie, código de barras y medidas.
 * ?placas=id,id · ?producto=id (todas sus placas en bodega) · ?sipl=id (las de una recepción).
 */
export default async function PrintLabels({ searchParams }: { searchParams: Promise<{ placas?: string; producto?: string; sipl?: string; formato?: string }> }) {
  const sp = await searchParams;
  const user = await getCurrentUser();
  if (!["erp.inventory.read", "erp.inventory.manage"].some((x) => user.permissions.has(x))) redirect("/");
  const supabase = await createClient();
  const select = "id, serial, barcode, block, bundle, length_cm, width_cm, rec_length_cm, rec_width_cm, pl_length_cm, pl_width_cm, qty_on_hand, unit_code, product_name, product_type, sku, thickness_mm, finish";
  let q = supabase.from("v_stock_units").select(select).limit(2000);
  if (sp.placas) {
    const ids = sp.placas.split(",").filter((x) => UUID.test(x)).slice(0, 500);
    if (!ids.length) notFound();
    q = q.in("id", ids);
  } else if (sp.producto && UUID.test(sp.producto)) {
    q = q.eq("product_id", sp.producto).eq("logistics_status", "recibida").in("status", ["disponible", "apartada", "asignada"]);
  } else if (sp.sipl && UUID.test(sp.sipl)) {
    const { data: lines } = await supabase.from("supplier_invoice_lines").select("id").eq("sipl_id", sp.sipl);
    const lineIds = (lines ?? []).map((l) => l.id as string);
    if (!lineIds.length) notFound();
    const { data: units } = await supabase.from("stock_units").select("id").in("supplier_invoice_line_id", lineIds).limit(2000);
    const ids = (units ?? []).map((u) => u.id as string);
    if (!ids.length) notFound();
    q = q.in("id", ids);
  } else notFound();
  const { data } = await q;
  type U = { id: string; serial: string; barcode: string | null; block: string | null; bundle: string | null; length_cm: number | null; width_cm: number | null; rec_length_cm: number | null; rec_width_cm: number | null; pl_length_cm: number | null; pl_width_cm: number | null; qty_on_hand: number | null; unit_code: string; product_name: string; product_type: string; sku: string; thickness_mm: number | null; finish: string | null };
  const labels: LabelData[] = ((data ?? []) as U[])
    .sort((a, b) => a.serial.localeCompare(b.serial, "es", { numeric: true }))
    .map((u) => {
      const l = u.length_cm ?? u.rec_length_cm ?? u.pl_length_cm;
      const w = u.width_cm ?? u.rec_width_cm ?? u.pl_width_cm;
      return {
        id: u.id,
        type: PRODUCT_TYPE_LABEL[u.product_type as ProductType] ?? u.product_type,
        name: u.product_name,
        sku: u.sku,
        serial: u.serial,
        barcode: u.barcode ?? u.serial,
        block: u.block,
        bundle: u.bundle,
        dims: l && w ? formatDims(l, w) : null,
        // En tránsito el saldo es 0: se usa el área de las medidas (packing list o recibidas).
        qty: Number(u.qty_on_hand) > 0
          ? formatQty(u.qty_on_hand, u.unit_code)
          : u.unit_code === "M2" && l && w ? formatQty(Math.round(((Number(l) * Number(w)) / 10000) * 10000) / 10000, "M2") : null,
        extra: [u.thickness_mm ? (Number(u.thickness_mm) % 10 === 0 ? `${Number(u.thickness_mm) / 10} cm` : `${u.thickness_mm} mm`) : null, u.finish].filter(Boolean).join(" · "),
      };
    });
  if (!labels.length) notFound();
  return <LabelSheet labels={labels} initialFormat={sp.formato === "carta" ? "carta" : "termica"} />;
}
