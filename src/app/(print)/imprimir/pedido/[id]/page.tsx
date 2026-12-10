import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { formatQty } from "@/lib/erp/inventory";
import { money } from "@/app/(workspace)/erp/sales/shared";
import { FULFILLMENT_LABEL, ORDER_LINE_SELECT, ORDER_SELECT, PAYMENT_METHOD_LABEL, orderBalance, type OrderLine, type OrderRow, type Payment } from "@/app/(workspace)/erp/sales/orders-shared";
import { SpsDoc, type DocLine } from "../../sps-doc";
import { UNIT_SELECT, billTo, companyLines, fmtDay, liveSnapshot, peopleNames, slabOf, type Snapshot } from "../../print-data";

export const metadata = { title: "Pedido" };

/** Pedido de venta como la plantilla de SPS (ADR-075), con placas asignadas, anticipos y saldo. */
export default async function PrintPedido({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  await getCurrentUser();
  const supabase = await createClient();
  const { data } = await supabase.from("sales_orders").select(`${ORDER_SELECT}, print_snapshot`).eq("id", id).maybeSingle();
  if (!data) notFound();
  const o = data as unknown as OrderRow & { print_snapshot: Snapshot | null };
  const cur = o.currency_code;
  const [lines, pays, terms, allocs, people, bill, live] = await Promise.all([
    supabase.from("sales_order_lines").select(ORDER_LINE_SELECT).eq("order_id", id).order("position"),
    supabase.from("sales_order_payments").select("id, folio, received_on, amount, currency_code, method, reference, status").eq("order_id", id).eq("status", "registrado").order("received_on"),
    o.payment_terms_code ? supabase.from("payment_terms").select("name").eq("code", o.payment_terms_code).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("sales_order_allocations").select(`order_line_id, stock_units(${UNIT_SELECT})`).eq("order_id", id).in("status", ["activa", "entregada"]),
    peopleNames(supabase),
    billTo(supabase, o.account_id),
    o.print_snapshot ? Promise.resolve(null) : liveSnapshot(supabase, cur, "pedido", o.warehouse_id),
  ]);
  const snap = o.print_snapshot ?? live!;
  type A = { order_line_id: string; stock_units: Parameters<typeof slabOf>[0] | null };
  const slabsBy = new Map<string, ReturnType<typeof slabOf>[]>();
  for (const a of (allocs.data ?? []) as unknown as A[]) if (a.stock_units) slabsBy.set(a.order_line_id, [...(slabsBy.get(a.order_line_id) ?? []), slabOf(a.stock_units)]);
  const docLines: DocLine[] = ((lines.data ?? []) as unknown as OrderLine[]).map((l) => ({
    name: l.description,
    sku: l.products?.sku ?? null,
    qty: formatQty(l.qty, l.unit_code),
    price: money(l.unit_price, cur),
    disc: Number(l.discount_pct) ? `${Number(l.discount_pct)}%` : "",
    total: money(l.line_total, cur),
    note: l.notes,
    slabs: (slabsBy.get(l.id) ?? []).sort((a, b) => a.serial.localeCompare(b.serial, "es", { numeric: true })),
  }));
  const c = snap.company;
  const createdBy = (o as unknown as { created_by: string | null }).created_by;
  return (
    <SpsDoc
      title="Pedido de venta"
      folio={o.folio}
      date={fmtDay(o.created_at)}
      sideNotes={o.requested_date ? [`Entrega solicitada ${fmtDay(o.requested_date)}`] : []}
      subtitle={o.quotes?.folio ? `Creado desde la cotización ${o.quotes.folio}` : null}
      company={{ name: c?.legal_name ?? "MAYA STONE IMPORTS SA DE CV", lines: companyLines(c) }}
      billTo={{ name: bill.name || o.accounts?.legal_name || "", lines: bill.lines }}
      shipTo={{
        name: o.project_name || o.deals?.name ? `Obra: ${o.project_name || o.deals?.name}` : "",
        lines: o.fulfillment_type === "recoge" ? ["Recoge en bodega"] : [FULFILLMENT_LABEL[o.fulfillment_type], o.ship_to ?? ""].filter(Boolean),
      }}
      strip={[
        ["Asesor", people[o.owner_id ?? ""] ?? ""],
        ["OC del cliente", o.customer_po ?? ""],
        ["Condiciones", (terms.data as { name: string } | null)?.name ?? ""],
        ["Moneda", cur + (o.exchange_rate && cur !== "MXN" ? ` · TC ${Number(o.exchange_rate).toFixed(4)}` : "")],
        ["Elaboró", people[createdBy ?? ""] ?? ""],
      ]}
      lines={docLines}
      banks={snap.banks}
      currency={cur}
      totals={[
        { label: "Subtotal", value: money(Number(o.subtotal) - Number(o.discount_total), cur) },
        { label: "IVA", value: money(o.tax_total, cur) },
        { label: `Total ${cur}`, value: money(o.total, cur), strong: true },
        ...((pays.data ?? []) as Payment[]).map((p) => ({ label: `Anticipo ${PAYMENT_METHOD_LABEL[p.method] ?? p.method} ${fmtDay(p.received_on)}`, value: `−${money(p.amount, p.currency_code)}`, quiet: true })),
        { label: "Saldo", value: money(orderBalance(o), cur), strong: true },
      ]}
      terms={snap.terms}
      notes={o.notes}
      signature="Recibí conforme · nombre y firma del cliente"
    />
  );
}
