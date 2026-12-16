import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { formatQty } from "@/lib/erp/inventory";
import { money } from "@/app/(workspace)/erp/sales/shared";
import { PO_LINE_SELECT, PO_SELECT, PURCHASING_PERMS, canSeePurchaseCosts, type PoLine, type PoRow, type PurchaseCosts } from "@/app/(workspace)/erp/purchases/shared";
import { SpsDoc, type DocLine } from "../../sps-doc";
import { billTo, companyLines, fmtDay as fmtDayEs, fmtDayEn, liveSnapshot, peopleNames, type Company } from "../../print-data";

export const metadata = { title: "Orden de compra" };

const T = {
  es: { title: "Orden de compra", vendor: "Proveedor", ship: "Enviar a", so: "SO del proveedor", terms: "Condiciones de pago", shipDate: "Embarque solicitado",
    currency: "Moneda", by: "Elaboró", fx: "TC", sub: "Subtotal", tax: "Impuesto", total: "Total", sign: "Autorizó", eta: "ETA", reqFor: "Para el pedido",
    draft: "Borrador", pending: "Por autorizar", cancelled: "Cancelada", exempt: "Exento", country: "País" },
  en: { title: "Purchase Order", vendor: "Vendor", ship: "Ship to", so: "Supplier SO", terms: "Payment terms", shipDate: "Requested ship date",
    currency: "Currency", by: "Prepared by", fx: "FX", sub: "Subtotal", tax: "Tax", total: "Total", sign: "Authorized by", eta: "ETA", reqFor: "For order",
    draft: "Draft", pending: "Pending approval", cancelled: "Cancelled", exempt: "Exempt", country: "Country" },
};

/**
 * Orden de compra impresa con la plantilla de MAYA (como cotización y pedido). Al proveedor extranjero sale en inglés
 * (se puede cambiar arriba). Quien no ve costos de compra (Almacén) la imprime sin precios. Borrador y por autorizar
 * salen con marca de agua: no se le manda al proveedor una OC que no está autorizada.
 */
export default async function PrintOc({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ lang?: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await getCurrentUser();
  if (!PURCHASING_PERMS.some((x) => user.permissions.has(x))) redirect("/");
  const supabase = await createClient();
  const { data } = await supabase.from("purchase_orders").select(PO_SELECT).eq("id", id).maybeSingle();
  if (!data) notFound();
  const po = data as unknown as PoRow;
  const sp = await searchParams;
  const lang: "es" | "en" = sp.lang === "en" || sp.lang === "es" ? sp.lang : po.accounts?.country && po.accounts.country !== "MX" ? "en" : "es";
  const t = T[lang];
  const fmtDay = lang === "en" ? fmtDayEn : fmtDayEs;
  const showCosts = canSeePurchaseCosts(user.permissions);
  const cur = po.currency_code;

  const [lines, people, vendor, snap, shipWh, costs, tax] = await Promise.all([
    supabase.from("purchase_order_lines").select(PO_LINE_SELECT).eq("po_id", id).order("position"),
    peopleNames(supabase),
    billTo(supabase, po.supplier_id),
    liveSnapshot(supabase, cur, "pedido", po.purchase_warehouse_id),
    po.ship_to_warehouse_id ? supabase.from("warehouses").select("name, branches(legal_name, address_line1, address_line2, city, state, postal_code, phone, email, website, rfc)").eq("id", po.ship_to_warehouse_id).maybeSingle() : Promise.resolve({ data: null }),
    showCosts ? supabase.rpc("erp_purchase_costs", { p_po: id }) : Promise.resolve({ data: null }),
    supabase.from("tax_rates").select("code, name").eq("code", po.tax_code).maybeSingle(),
  ]);
  const c = (costs.data ?? null) as PurchaseCosts | null;
  const docLines: DocLine[] = ((lines.data ?? []) as unknown as PoLine[]).map((l) => ({
    name: l.description,
    sku: l.products?.sku ?? null,
    qty: formatQty(l.qty, l.unit_code),
    price: c ? money(Number(c.lines[l.id]?.unit_cost ?? 0), cur) : "",
    disc: "",
    total: c ? money(Number(c.lines[l.id]?.line_total ?? 0), cur) : "",
    note: [l.eta ? `${t.eta} ${fmtDay(l.eta)}` : null, l.notes].filter(Boolean).join(" · ") || null,
    slabs: [],
  }));
  const ship = shipWh.data as { name: string; branches: Company | null } | null;
  const company = snap.company;
  const taxName = (tax.data as { name: string } | null)?.name ?? po.tax_code;
  const watermark = po.status === "borrador" ? t.draft : po.status === "por_autorizar" ? t.pending : po.status === "cancelada" ? t.cancelled : null;
  const base = `/imprimir/oc/${id}`;
  return (
    <SpsDoc
      lang={lang}
      langLinks={{ es: `${base}?lang=es`, en: `${base}?lang=en` }}
      title={t.title}
      folio={po.folio}
      date={fmtDay(po.issued_at ?? po.created_at)}
      sideNotes={po.requested_ship_date ? [`${t.shipDate} ${fmtDay(po.requested_ship_date)}`] : []}
      subtitle={null}
      company={{ name: company?.legal_name ?? "MAYA STONE IMPORTS SA DE CV", lines: companyLines(company) }}
      leftTitle={t.vendor}
      billTo={{
        name: vendor.name || po.accounts?.legal_name || "",
        lines: [...vendor.lines, ...(po.accounts?.country ? [`${t.country}: ${po.accounts.country}`] : []), ...(po.accounts?.phone_e164 ? [`Tel. ${po.accounts.phone_e164}`] : [])],
      }}
      rightTitle={t.ship}
      shipTo={{ name: ship?.branches?.legal_name ?? company?.legal_name ?? "MAYA STONE IMPORTS SA DE CV", lines: ship?.branches ? companyLines(ship.branches) : companyLines(company) }}
      strip={[
        [t.so, po.supplier_so ?? ""],
        [t.terms, po.payment_terms_text ?? ""],
        [t.currency, cur + (po.exchange_rate && cur !== "MXN" && lang === "es" ? ` · ${t.fx} ${Number(po.exchange_rate).toFixed(4)}` : "")],
        [t.by, people[po.created_by ?? ""] ?? ""],
      ]}
      lines={docLines}
      banks={[]}
      currency={cur}
      hideDiscount
      noPrices={!showCosts}
      totals={c?.po ? [
        { label: t.sub, value: money(Number(c.po.subtotal), cur) },
        { label: `${t.tax} (${Number(c.po.tax_total) ? taxName : t.exempt})`, value: money(Number(c.po.tax_total), cur) },
        { label: `${t.total} ${cur}`, value: money(Number(c.po.total), cur), strong: true },
      ] : []}
      terms={null}
      notes={po.notes}
      signature={`${t.sign}${po.approved_by && people[po.approved_by] ? ` · ${people[po.approved_by]}` : ""}`}
      watermark={watermark}
    />
  );
}
