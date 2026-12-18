import type { createClient } from "@/lib/supabase/server";
import type { MaterialTax } from "@/lib/erp/tax";
import type { SkuCode } from "./actions";

/** Listas que necesita el formulario de producto (ADR-128): el catálogo y el «Material nuevo» de la OC usan las mismas. */
export type ProductFormOptions = {
  units: { value: string; label: string }[];
  currencies: string[];
  skuCodes: SkuCode[];
  fractions: { code: string; description: string; igi_rate: number }[];
  taxDefaults: MaterialTax[];
};

export async function loadProductFormOptions(
  supabase: Awaited<ReturnType<typeof createClient>>,
  withSkuCodes: boolean,
): Promise<ProductFormOptions> {
  const [units, currencies, skuCodes, fractions, taxDefaults] = await Promise.all([
    supabase.from("units_of_measure").select("code, name").eq("is_active", true).order("code"),
    supabase.from("currencies").select("code").eq("is_active", true).order("code"),
    withSkuCodes ? supabase.from("sku_codes").select("kind, code, name").eq("is_active", true).order("kind").order("position") : null,
    supabase.from("tariff_fractions").select("code, description, igi_rate").eq("is_active", true).order("position").order("code"),
    supabase.from("material_tax_defaults").select("material, sat_product_key, sat_description, tariff_code, confirmed").order("position"),
  ]);
  return {
    units: (units.data ?? []).map((u) => ({ value: u.code as string, label: `${u.code} · ${u.name}` })),
    currencies: (currencies.data ?? []).map((c) => c.code as string),
    skuCodes: (skuCodes?.data ?? []) as SkuCode[],
    fractions: (fractions.data ?? []) as ProductFormOptions["fractions"],
    taxDefaults: (taxDefaults.data ?? []) as MaterialTax[],
  };
}
