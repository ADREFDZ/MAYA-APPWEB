import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { formatQty } from "@/lib/erp/inventory";
import { QUOTE_SELECT, money, type QuoteRow } from "@/app/(workspace)/erp/sales/shared";
import { SpsDoc, type DocLine } from "../../sps-doc";
import { UNIT_SELECT, billTo, companyLines, fmtDay, liveSnapshot, peopleNames, slabOf, type Snapshot } from "../../print-data";

export const metadata = { title: "Cotización" };

/** Cotización MAYA como la plantilla de SPS (ADR-075). Las notas internas no salen. */
export default async function PrintCotizacion({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  await getCurrentUser();
  const supabase = await createClient();
  const { data } = await supabase.from("quotes").select(`${QUOTE_SELECT}, created_by, print_snapshot`).eq("id", id).maybeSingle();
  if (!data) notFound();
  const q = data as unknown as QuoteRow & { created_by: string | null; print_snapshot: Snapshot | null };
  const cur = q.currency_code;
  const [lines, terms, tax, people, bill, live, settings] = await Promise.all([
    supabase.from("quote_lines").select("id, position, description, unit_code, qty, unit_price, discount_pct, line_total, sold_as, hide_line, products(sku, name)").eq("quote_id", id).order("position"),
    q.payment_terms_code ? supabase.from("payment_terms").select("name").eq("code", q.payment_terms_code).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("tax_rates").select("name").eq("code", q.tax_code).maybeSingle(),
    peopleNames(supabase),
    billTo(supabase, q.account_id),
    q.print_snapshot ? Promise.resolve(null) : liveSnapshot(supabase, cur, "cotizacion"),
    supabase.from("sales_settings").select("min_deposit_pct").limit(1).maybeSingle(),
  ]);
  const snap = q.print_snapshot ?? live!;
  type L = { id: string; description: string; unit_code: string; qty: number; unit_price: number; discount_pct: number; line_total: number; sold_as: boolean; hide_line: boolean; products: { sku: string; name: string } | null };
  // Como SPS: «Hide line» no se imprime; sin «Sold as» va el nombre del producto (y la descripción si dice algo más).
  const printed = ((lines.data ?? []) as unknown as L[]).filter((l) => !l.hide_line);
  const units = printed.length
    ? await supabase.from("quote_line_units").select(`quote_line_id, stock_units(${UNIT_SELECT})`).in("quote_line_id", printed.map((l) => l.id))
    : { data: [] };
  type U = { quote_line_id: string; stock_units: Parameters<typeof slabOf>[0] | null };
  const slabsBy = new Map<string, ReturnType<typeof slabOf>[]>();
  for (const u of (units.data ?? []) as unknown as U[]) if (u.stock_units) slabsBy.set(u.quote_line_id, [...(slabsBy.get(u.quote_line_id) ?? []), slabOf(u.stock_units)]);
  const name = (l: L) => (l.sold_as || !l.products ? l.description : l.description && l.description !== l.products.name ? `${l.products.name} · ${l.description}` : l.products.name);
  const docLines: DocLine[] = printed.map((l) => ({
    name: name(l),
    sku: l.products?.sku ?? null,
    qty: formatQty(l.qty, l.unit_code),
    price: money(l.unit_price, cur),
    disc: Number(l.discount_pct) ? `${Number(l.discount_pct)}%` : "",
    total: money(l.line_total, cur),
    slabs: (slabsBy.get(l.id) ?? []).sort((a, b) => a.serial.localeCompare(b.serial, "es", { numeric: true })),
  }));
  const deposit = Number((settings.data as { min_deposit_pct: number } | null)?.min_deposit_pct ?? 0);
  const c = snap.company;
  return (
    <SpsDoc
      title="Cotización"
      folio={q.folio}
      date={fmtDay(q.created_at)}
      sideNotes={q.expiry_date ? [`Vence ${fmtDay(q.expiry_date)}`] : []}
      company={{ name: c?.legal_name ?? "MAYA STONE IMPORTS SA DE CV", lines: companyLines(c) }}
      billTo={{ name: bill.name || q.accounts?.legal_name || "", lines: bill.lines }}
      shipTo={{
        name: q.project_name || q.deals?.name ? `Obra: ${q.project_name || q.deals?.name}` : "",
        lines: q.fulfillment_type === "recoge" ? ["Recoge en bodega"] : q.ship_to ? [q.ship_to] : [],
      }}
      strip={[
        ["Asesor", people[q.owner_id ?? ""] ?? ""],
        ["OC del cliente", q.customer_po ?? ""],
        ["Condiciones", (terms.data as { name: string } | null)?.name ?? ""],
        ["Moneda", cur],
        ["Elaboró", people[q.created_by ?? ""] ?? ""],
      ]}
      lines={docLines}
      banks={snap.banks}
      currency={cur}
      totals={[
        { label: "Subtotal", value: money(Number(q.subtotal) - Number(q.discount_total), cur) },
        { label: (tax.data as { name: string } | null)?.name ?? "IVA", value: money(q.tax_total, cur) },
        { label: `Total ${cur}`, value: money(q.total, cur), strong: true },
        ...(deposit > 0 ? [{ label: `Anticipo requerido (${deposit}%)`, value: money(Math.round(Number(q.total) * deposit) / 100, cur), quiet: true }] : []),
      ]}
      terms={snap.terms}
      notes={q.notes}
      signature="Acepto · nombre y firma del cliente"
    />
  );
}
