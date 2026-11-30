import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { formatQty } from "@/lib/erp/inventory";
import { QUOTE_SELECT, money, type QuoteRow } from "@/app/(workspace)/erp/sales/shared";
import { PrintSheet, PrintTable } from "../../doc";

export const metadata = { title: "Cotización" };
const fmt = (d: string) => new Intl.DateTimeFormat("es-MX", { day: "2-digit", month: "short", year: "numeric", timeZone: "America/Mexico_City" }).format(new Date(d));

/** Cotización MAYA para imprimir o guardar como PDF. Las notas internas no salen. */
export default async function PrintCotizacion({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  await getCurrentUser();
  const supabase = await createClient();
  const { data } = await supabase.from("quotes").select(QUOTE_SELECT).eq("id", id).maybeSingle();
  if (!data) notFound();
  const q = data as unknown as QuoteRow;
  const [lines, terms, tax, people] = await Promise.all([
    supabase.from("quote_lines").select("position, description, unit_code, qty, unit_price, discount_pct, line_total, sold_as, hide_line, products(sku, name)").eq("quote_id", id).order("position"),
    q.payment_terms_code ? supabase.from("payment_terms").select("name").eq("code", q.payment_terms_code).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("tax_rates").select("name").eq("code", q.tax_code).maybeSingle(),
    supabase.rpc("crm_people"),
  ]);
  const cur = q.currency_code;
  const seller = ((people.data ?? []) as { id: string; name: string }[]).find((x) => x.id === q.owner_id)?.name ?? "";
  type L = { position: number; description: string; unit_code: string; qty: number; unit_price: number; discount_pct: number; line_total: number; sold_as: boolean; hide_line: boolean; products: { sku: string; name: string } | null };
  // Como SPS: «Hide line» no se imprime; sin «Sold as» va el nombre del producto (y la descripción si dice algo más).
  const printed = ((lines.data ?? []) as unknown as L[]).filter((l) => !l.hide_line);
  const label = (l: L) => (l.sold_as || !l.products ? l.description : l.description && l.description !== l.products.name ? `${l.products.name} · ${l.description}` : l.products.name);
  return (
    <PrintSheet
      title="Cotización"
      folio={q.folio}
      meta={[
        ["Cliente", q.accounts?.trade_name || q.accounts?.legal_name || ""],
        ["Fecha", fmt(q.created_at)],
        ["Obra", q.project_name ?? q.deals?.name ?? ""],
        ["OC del cliente", q.customer_po ?? ""],
        ["Asesor", seller],
        ["Vence", q.expiry_date ? fmt(`${q.expiry_date}T12:00:00`) : ""],
        ["Entrega", q.fulfillment_type === "recoge" ? "Recoge en bodega" : (q.ship_to ?? "")],
        ["Condiciones", (terms.data as { name: string } | null)?.name ?? ""],
        ["Moneda", cur],
      ]}
    >
      <PrintTable
        head={["#", "Material / concepto", "SKU", "Cantidad", "Precio", "Desc.", "Importe"]}
        right={[3, 4, 5, 6]}
        rows={printed.map((l, i) => [
          (i + 1) * 10, label(l), l.products?.sku ?? "", formatQty(l.qty, l.unit_code),
          money(l.unit_price, cur), Number(l.discount_pct) ? `${Number(l.discount_pct)}%` : "", money(l.line_total, cur),
        ])}
      />
      <dl className="ml-auto mt-4 w-72 space-y-1">
        <div className="flex justify-between"><dt>Subtotal</dt><dd className="tabular-nums">{money(Number(q.subtotal) - Number(q.discount_total), cur)}</dd></div>
        <div className="flex justify-between"><dt>{(tax.data as { name: string } | null)?.name ?? "IVA"}</dt><dd className="tabular-nums">{money(q.tax_total, cur)}</dd></div>
        <div className="flex justify-between border-t border-(--ink) pt-1 font-semibold"><dt>Total {cur}</dt><dd className="tabular-nums">{money(q.total, cur)}</dd></div>
      </dl>
      {q.notes && <p className="mt-6 whitespace-pre-line"><span className="text-(--ink-muted)">Notas:</span> {q.notes}</p>}
      <p className="mt-6 text-[10px] text-(--ink-muted)">Documento sin validez fiscal.</p>
    </PrintSheet>
  );
}
