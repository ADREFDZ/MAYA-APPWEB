import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { formatQty } from "@/lib/erp/inventory";
import { money } from "@/app/(workspace)/erp/sales/shared";
import { FULFILLMENT_LABEL, ORDER_LINE_SELECT, ORDER_SELECT, PAYMENT_METHOD_LABEL, orderBalance, type OrderLine, type OrderRow, type Payment } from "@/app/(workspace)/erp/sales/orders-shared";
import { PrintSheet, PrintTable } from "../../doc";

export const metadata = { title: "Pedido" };
const fmt = (d: string) => new Intl.DateTimeFormat("es-MX", { day: "2-digit", month: "short", year: "numeric", timeZone: "America/Mexico_City" }).format(new Date(d.length === 10 ? `${d}T12:00:00` : d));

/** Pedido de venta para imprimir o mandar al cliente (confirmación de pedido con anticipos y saldo). */
export default async function PrintPedido({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  await getCurrentUser();
  const supabase = await createClient();
  const { data } = await supabase.from("sales_orders").select(ORDER_SELECT).eq("id", id).maybeSingle();
  if (!data) notFound();
  const o = data as unknown as OrderRow;
  const [lines, pays, terms] = await Promise.all([
    supabase.from("sales_order_lines").select(ORDER_LINE_SELECT).eq("order_id", id).order("position"),
    supabase.from("sales_order_payments").select("id, folio, received_on, amount, currency_code, method, reference, status").eq("order_id", id).eq("status", "registrado").order("received_on"),
    o.payment_terms_code ? supabase.from("payment_terms").select("name").eq("code", o.payment_terms_code).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const cur = o.currency_code;
  return (
    <PrintSheet
      title="Pedido de venta"
      folio={o.folio}
      meta={[
        ["Cliente", o.accounts?.trade_name || o.accounts?.legal_name || ""],
        ["Fecha", fmt(o.created_at)],
        ["Cotización", o.quotes?.folio ?? ""],
        ["Obra", o.project_name ?? ""],
        ["OC del cliente", o.customer_po ?? ""],
        ["Tipo", FULFILLMENT_LABEL[o.fulfillment_type]],
        ["Enviar a", o.fulfillment_type === "recoge" ? "" : (o.ship_to ?? "")],
        ["Condiciones", (terms.data as { name: string } | null)?.name ?? ""],
        ["Moneda", cur + (o.exchange_rate ? ` (1 ${cur} = ${money(o.exchange_rate, "MXN")})` : "")],
      ]}
    >
      <PrintTable
        head={["#", "Concepto", "SKU", "Cantidad", "Precio", "Desc.", "Importe"]}
        right={[3, 4, 5, 6]}
        rows={((lines.data ?? []) as unknown as OrderLine[]).map((l, i) => [
          (i + 1) * 10, l.description, l.products?.sku ?? "", formatQty(l.qty, l.unit_code),
          money(l.unit_price, cur), Number(l.discount_pct) ? `${Number(l.discount_pct)}%` : "", money(l.line_total, cur),
        ])}
      />
      <dl className="ml-auto mt-4 w-72 space-y-1">
        <div className="flex justify-between"><dt>Subtotal</dt><dd className="tabular-nums">{money(Number(o.subtotal) - Number(o.discount_total), cur)}</dd></div>
        <div className="flex justify-between"><dt>IVA</dt><dd className="tabular-nums">{money(o.tax_total, cur)}</dd></div>
        <div className="flex justify-between border-t border-(--ink) pt-1 font-semibold"><dt>Total {cur}</dt><dd className="tabular-nums">{money(o.total, cur)}</dd></div>
        {((pays.data ?? []) as Payment[]).map((p) => (
          <div key={p.id} className="flex justify-between text-[11px]"><dt>Anticipo {PAYMENT_METHOD_LABEL[p.method] ?? p.method} {fmt(p.received_on)}</dt><dd className="tabular-nums">−{money(p.amount, p.currency_code)}</dd></div>
        ))}
        <div className="flex justify-between font-semibold"><dt>Saldo</dt><dd className="tabular-nums">{money(orderBalance(o), cur)}</dd></div>
      </dl>
      {o.notes && <p className="mt-6 whitespace-pre-line"><span className="text-(--ink-muted)">Notas:</span> {o.notes}</p>}
      <p className="mt-6 text-[10px] text-(--ink-muted)">Documento sin validez fiscal.</p>
    </PrintSheet>
  );
}
