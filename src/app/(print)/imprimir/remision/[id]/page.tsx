import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { formatDims, formatQty } from "@/lib/erp/inventory";
import { DELIVERY_LINE_SELECT, DELIVERY_SELECT, DELIVERY_SLAB_SELECT, DELIVERY_STATUS_LABEL, type DeliveryLine, type DeliveryRow, type DeliverySlab } from "@/app/(workspace)/erp/sales/deliveries-shared";
import { FULFILLMENT_LABEL } from "@/app/(workspace)/erp/sales/orders-shared";
import { PrintSheet, PrintTable } from "../../doc";

export const metadata = { title: "Remisión" };
const fmt = (d: string) => new Intl.DateTimeFormat("es-MX", { day: "2-digit", month: "short", year: "numeric", timeZone: "America/Mexico_City" }).format(new Date(d.length === 10 ? `${d}T12:00:00` : d));

/** Hoja de surtido / remisión para imprimir: sin precios, con firma de quien recibe. */
export default async function PrintRemision({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  await getCurrentUser();
  const supabase = await createClient();
  const { data } = await supabase.from("sales_deliveries").select(DELIVERY_SELECT).eq("id", id).maybeSingle();
  if (!data) notFound();
  const d = data as unknown as DeliveryRow;
  const { data: lines } = await supabase.from("sales_delivery_lines").select(DELIVERY_LINE_SELECT).eq("delivery_id", id);
  const list = ((lines ?? []) as unknown as DeliveryLine[]).sort((a, b) => (a.sales_order_lines?.position ?? 0) - (b.sales_order_lines?.position ?? 0));
  const ids = list.map((l) => l.stock_unit_id).filter(Boolean) as string[];
  const { data: slabs } = ids.length ? await supabase.from("v_stock_units").select(DELIVERY_SLAB_SELECT).in("id", ids) : { data: [] };
  const sm = new Map(((slabs ?? []) as DeliverySlab[]).map((s) => [s.id, s]));
  const o = d.sales_orders;
  const m2 = list.filter((l) => l.unit_code === "M2").reduce((s, l) => s + Number(l.qty), 0);
  return (
    <PrintSheet
      title={d.status === "entregada" ? "Remisión" : "Hoja de surtido"}
      folio={d.folio}
      meta={[
        ["Cliente", o?.accounts ? `${o.accounts.trade_name || o.accounts.legal_name}${o.accounts.customer_number ? ` (${o.accounts.customer_number})` : ""}` : ""],
        ["Pedido", o?.folio ?? ""],
        ["Obra", o?.project_name ?? ""],
        ["OC del cliente", o?.customer_po ?? ""],
        ["Tipo", FULFILLMENT_LABEL[d.fulfillment_type]],
        ["Ubicación", d.warehouses?.code ?? ""],
        ["Enviar a", d.fulfillment_type === "recoge" ? "Recoge en bodega" : (d.ship_to ?? "")],
        ["Fecha solicitada", d.requested_date ? fmt(d.requested_date) : ""],
        ["Estado", DELIVERY_STATUS_LABEL[d.status]],
        ["Salió el", d.delivered_on ? fmt(d.delivered_on) : ""],
        ["Vehículo · chofer", [d.vehicle, d.driver].filter(Boolean).join(" · ")],
      ]}
    >
      <PrintTable
        head={["Producto", "Serie", "Código", "Bloque", "Bundle", "Rack", "Medidas", "Cantidad"]}
        right={[6, 7]}
        rows={list.map((l) => {
          const s = l.stock_unit_id ? sm.get(l.stock_unit_id) : null;
          return [l.sales_order_lines?.description ?? "", s?.serial ?? "", s?.barcode ?? "", s?.block ?? "", s?.bundle ?? "", s?.location_code ?? "", s ? formatDims(s.length_cm, s.width_cm) : "", formatQty(l.qty, l.unit_code)];
        })}
      />
      <p className="mt-2 text-right font-semibold">{list.filter((l) => l.stock_unit_id).length} placas{m2 ? ` · ${formatQty(m2, "M2")}` : ""}</p>
      {d.notes && <p className="mt-4"><span className="text-(--ink-muted)">Notas:</span> {d.notes}</p>}
      {/* Firmas como en operación: Almacén entrega, el chofer firma con fecha y el cliente recibe. */}
      <div className="mt-16 grid grid-cols-3 gap-8 text-center text-[11px]">
        <div>
          <div className="border-t border-(--ink) pt-1">Entregó (Almacén MAYA)</div>
          <p className="mt-3 text-left text-[10px] text-(--ink-muted)">Fecha: ____________________</p>
        </div>
        <div>
          <div className="border-t border-(--ink) pt-1">Chofer{d.driver ? `: ${d.driver}` : " (nombre y firma)"}</div>
          <p className="mt-3 text-left text-[10px] text-(--ink-muted)">Fecha: ____________________</p>
        </div>
        <div>
          <div className="border-t border-(--ink) pt-1">Recibió{d.received_by_name ? `: ${d.received_by_name}` : " (nombre y firma)"}</div>
          <p className="mt-3 text-left text-[10px] text-(--ink-muted)">Fecha: ____________________</p>
        </div>
      </div>
      <p className="mt-6 text-[10px] text-(--ink-muted)">Al firmar, quien recibe confirma que el material llegó completo y en buen estado. La piedra natural varía en tono y veta de placa a placa.</p>
    </PrintSheet>
  );
}
