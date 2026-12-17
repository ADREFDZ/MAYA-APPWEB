import type { MaterialTax } from "@/lib/erp/tax";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { PRICE_COLUMNS, PRODUCT_COLUMNS } from "../shared";
import type { PriceRow, ProductRow, SkuCode, StockRow } from "../actions";
import { ProductDetail, type DetailData } from "./product-detail";
import { toPricing } from "@/lib/erp/pricing";
import { getTr } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Producto") };
}

const READERS = ["erp.catalog.read", "erp.catalog.manage", "erp.inventory.read", "erp.inventory.manage"];
const UNIT_SELECT =
  "id, serial, barcode, block, bundle, supplier_ref, supplier_barcode, length_cm, width_cm, rec_length_cm, rec_width_cm, pl_length_cm, pl_width_cm, qty_on_hand, unit_code, status, logistics_status, condition_status, is_remnant, warehouse_code, location_code, received_on, hold_id, hold_customer, hold_by, held_at, alloc_order_id, alloc_order_folio";

/** Ficha del producto (vItem de SPS): datos, precios, costos (solo con permiso), existencia y pestañas. */
export default async function ProductoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await getCurrentUser();
  const p = user.permissions;
  if (!READERS.some((x) => p.has(x))) redirect("/");
  const canSeePrices = p.has("erp.catalog.read") || p.has("erp.catalog.manage");
  const canManage = p.has("erp.catalog.manage");
  const canSeeInventory = p.has("erp.inventory.read") || p.has("erp.inventory.manage");
  const canSeeSales = ["erp.orders.read", "erp.orders.manage", "crm.deals.read", "crm.deals.read_own"].some((x) => p.has(x));
  const canSeePurchases = ["erp.purchasing.read", "erp.purchasing.manage", "erp.purchasing.approve", "erp.landed_cost.manage"].some((x) => p.has(x));
  const canSeeCosts = p.has("finance.costs.read");

  const supabase = await createClient();
  const none = Promise.resolve({ data: [] as never[], error: null });
  const [product, prices, stock, units, holds, quotes, orders, pos, sipl, custPrices, unitOpts, currencies, skuCodes, fractions, taxDefaults] = await Promise.all([
    supabase.from("products").select(PRODUCT_COLUMNS).eq("id", id).maybeSingle(),
    canSeePrices ? supabase.from("product_prices").select(PRICE_COLUMNS).eq("product_id", id).eq("is_active", true) : none,
    supabase.rpc("erp_product_stock"),
    canSeeInventory
      ? supabase.from("v_stock_units").select(UNIT_SELECT).eq("product_id", id).in("status", ["disponible", "apartada", "asignada"]).order("serial").limit(3000)
      : none,
    canSeeInventory
      ? supabase.from("stock_holds").select("id, stock_unit_id, held_by, customer_name, project, created_at, stock_units(serial, block, bundle)").eq("product_id", id).eq("status", "activo").order("created_at", { ascending: false })
      : none,
    canSeeSales
      ? supabase
          .from("quote_lines")
          .select("id, qty, unit_code, unit_price, line_total, quotes!inner(id, folio, version, status, created_at, expiry_date, currency_code, project_name, accounts(legal_name, trade_name))")
          .eq("product_id", id)
          .in("quotes.status", ["borrador", "por_aprobar", "aprobada", "enviada"])
          .limit(500)
      : none,
    canSeeSales
      ? supabase
          .from("sales_order_lines")
          .select("id, qty, unit_code, unit_price, line_total, sales_orders!inner(id, folio, status, created_at, currency_code, project_name, accounts(legal_name, trade_name))")
          .eq("product_id", id)
          .in("sales_orders.status", ["por_confirmar", "confirmado"])
          .limit(500)
      : none,
    canSeePurchases
      ? supabase
          .from("purchase_order_lines")
          .select("id, qty, unit_code, eta, purchase_orders!inner(id, folio, status, created_at, requested_ship_date, accounts(legal_name, trade_name))")
          .eq("product_id", id)
          .in("purchase_orders.status", ["borrador", "emitida", "parcial"])
          .limit(500)
      : none,
    canSeePurchases
      ? supabase
          .from("supplier_invoice_lines")
          .select("id, billed_qty, unit_code, supplier_invoices!inner(id, folio, status, transit_status, eta, container_number, invoice_number, accounts(legal_name, trade_name))")
          .eq("product_id", id)
          .eq("supplier_invoices.status", "capturada")
          .limit(500)
      : none,
    canSeePrices
      ? supabase.from("customer_prices").select("id, price, currency_code, unit_code, valid_from, valid_to, notes, accounts(legal_name, trade_name)").eq("product_id", id).eq("is_active", true)
      : none,
    supabase.from("units_of_measure").select("code, name, sat_unit_key").eq("is_active", true).order("code"),
    supabase.from("currencies").select("code").eq("is_active", true).order("code"),
    canManage ? supabase.from("sku_codes").select("kind, code, name").eq("is_active", true).order("kind").order("position") : none,
    supabase.from("tariff_fractions").select("code, description, igi_rate, is_active").order("position").order("code"),
    supabase.from("material_tax_defaults").select("material, sat_product_key, sat_description, tariff_code, confirmed").order("position"),
  ]);
  if (!product.data) notFound();

  // Costos (Avg/Last Landed y FOB de SPS): solo Dirección/Finanzas; la base no se los da a nadie más.
  let costs: DetailData["costs"] = null;
  if (canSeeCosts) {
    const { data: c } = await supabase
      .from("stock_unit_costs")
      .select("fob_cost, landed_cost, currency_code, created_at, stock_units!inner(product_id, length_cm, width_cm)")
      .eq("stock_units.product_id", id)
      .order("created_at", { ascending: false })
      .limit(5000);
    const rows = (c ?? []) as unknown as { fob_cost: number | null; landed_cost: number | null; currency_code: string }[];
    const avg = (k: "fob_cost" | "landed_cost") => {
      const v = rows.map((r) => Number(r[k])).filter((n) => n > 0);
      return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
    };
    const last = (k: "fob_cost" | "landed_cost") => rows.find((r) => Number(r[k]) > 0)?.[k] ?? null;
    costs = rows.length
      ? { currency: rows[0].currency_code, avgLanded: avg("landed_cost"), lastLanded: last("landed_cost"), avgFob: avg("fob_cost"), lastFob: last("fob_cost") }
      : { currency: "USD", avgLanded: null, lastLanded: null, avgFob: null, lastFob: null };
  }

  // Costo final y precios sugeridos (ADR-116): misma función que la cotización; solo con permiso de ver costos.
  let pricing: DetailData["pricing"] = null;
  let priceSettings: DetailData["priceSettings"] = null;
  if (canSeeCosts) {
    const [pr, st] = await Promise.all([
      supabase.rpc("erp_product_pricing", { p_ids: [id] }),
      supabase.from("sales_settings").select("min_margin_imported, min_margin_national, list_margin, commission_pct").limit(1).maybeSingle(),
    ]);
    const row = ((pr.data ?? []) as Record<string, unknown>[])[0];
    pricing = row ? toPricing(row) : null;
    if (st.data) priceSettings = Object.fromEntries(Object.entries(st.data).map(([k, v]) => [k, Number(v)])) as DetailData["priceSettings"];
  }
  const fractionRows = (fractions.data ?? []) as { code: string; description: string; igi_rate: number; is_active: boolean }[];

  const data: DetailData = {
    product: product.data as unknown as ProductRow,
    prices: (prices.data ?? []) as PriceRow[],
    stock: ((stock.data ?? []) as StockRow[]).find((s) => s.product_id === id) ?? null,
    units: (units.data ?? []) as unknown as DetailData["units"],
    holds: (holds.data ?? []) as unknown as DetailData["holds"],
    quotes: (quotes.data ?? []) as unknown as DetailData["quotes"],
    orders: (orders.data ?? []) as unknown as DetailData["orders"],
    pos: (pos.data ?? []) as unknown as DetailData["pos"],
    sipl: (sipl.data ?? []) as unknown as DetailData["sipl"],
    customerPrices: (custPrices.data ?? []) as unknown as DetailData["customerPrices"],
    costs,
    pricing,
    priceSettings,
    fraction: fractionRows.find((x) => x.code === (product.data as unknown as ProductRow).tariff_code) ?? null,
  };

  return (
    <ProductDetail
      initial={data}
      units={(unitOpts.data ?? []).map((u) => ({ value: u.code as string, label: `${u.code} · ${u.name}` }))}
      currencies={(currencies.data ?? []).map((c) => c.code as string)}
      skuCodes={(skuCodes.data ?? []) as SkuCode[]}
      taxDefaults={(taxDefaults.data ?? []) as MaterialTax[]}
      satUnit={((unitOpts.data ?? []) as { code: string; sat_unit_key: string | null }[]).find((u) => u.code === (product.data as unknown as ProductRow).unit_code)?.sat_unit_key ?? null}
      fractions={fractionRows.filter((x) => x.is_active || x.code === (product.data as unknown as ProductRow).tariff_code)}
      perms={{ canManage, canSeePrices, canSeeInventory, canSeeSales, canSeePurchases, canSeeCosts }}
    />
  );
}
