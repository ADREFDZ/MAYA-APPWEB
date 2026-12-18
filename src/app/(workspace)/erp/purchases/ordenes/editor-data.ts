import type { createClient } from "@/lib/supabase/server";
import { loadProductFormOptions, type ProductFormOptions } from "../../lists/productos/form-options";

export type SupplierOpt = { id: string; name: string; currency: string; terms: string | null; kind: string | null; country: string };
export type ProductOpt = { id: string; sku: string; name: string; unit_code: string };
export type WarehouseOpt = { id: string; code: string; name: string };
export type EditorData = { suppliers: SupplierOpt[]; products: ProductOpt[]; warehouses: WarehouseOpt[]; taxes: { code: string; name: string; rate: number }[]; units: string[]; usdRate: number | null;
  /** Listas del formulario de producto, solo para quien puede dar de alta materiales (ADR-128). */
  productForm: ProductFormOptions | null };

/** Catálogos del editor de OC en una sola ronda. */
export async function loadEditorData(supabase: Awaited<ReturnType<typeof createClient>>, canCreateProducts = false): Promise<EditorData> {
  const [sup, prod, wh, tax, units, rate, productForm] = await Promise.all([
    supabase.from("accounts").select("id, legal_name, trade_name, preferred_currency, supplier_terms_text, supplier_kind, country").eq("is_supplier", true).eq("is_active", true).order("legal_name").limit(2000),
    supabase.from("products").select("id, sku, name, unit_code").eq("is_active", true).order("name").limit(5000),
    supabase.from("warehouses").select("id, code, name").eq("is_active", true).eq("holds_stock", true).order("code"),
    supabase.from("tax_rates").select("code, name, rate").eq("is_active", true).order("rate", { ascending: false }),
    supabase.from("units_of_measure").select("code").order("code"),
    supabase.from("exchange_rates").select("rate").eq("currency_code", "USD").eq("base_currency_code", "MXN").order("rate_date", { ascending: false }).limit(1).maybeSingle(),
    canCreateProducts ? loadProductFormOptions(supabase, true) : Promise.resolve(null),
  ]);
  return {
    suppliers: ((sup.data ?? []) as { id: string; legal_name: string; trade_name: string | null; preferred_currency: string; supplier_terms_text: string | null; supplier_kind: string | null; country: string | null }[]).map((s) => ({
      id: s.id, name: s.trade_name || s.legal_name, currency: s.preferred_currency, terms: s.supplier_terms_text, kind: s.supplier_kind, country: (s.country ?? "MX").trim().toUpperCase(),
    })),
    products: (prod.data ?? []) as ProductOpt[],
    warehouses: (wh.data ?? []) as WarehouseOpt[],
    taxes: ((tax.data ?? []) as { code: string; name: string; rate: number }[]).map((t) => ({ ...t, rate: Number(t.rate) })),
    units: ((units.data ?? []) as { code: string }[]).map((u) => u.code),
    usdRate: rate.data ? Number((rate.data as { rate: number }).rate) : null,
    productForm,
  };
}
