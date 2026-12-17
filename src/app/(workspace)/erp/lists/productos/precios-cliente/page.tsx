import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { CustomerPricesView, type CustomerPrice } from "./customer-prices-view";
import { getTr } from "@/lib/i18n/server";
import { CUSTOMER_PRICE_SELECT, PRICE_COLUMNS } from "../shared";
import type { PriceRow } from "../actions";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Precios por cliente") };
}

/**
 * Precios por cliente (Customer Price List / Special Prices de SPS): precio especial de un producto para una
 * cuenta, con inicio y vencimiento opcional. Al cotizar a ese cliente, la línea toma este precio antes que la lista.
 */
export default async function PreciosClientePage() {
  const user = await getCurrentUser();
  const p = user.permissions;
  if (!p.has("erp.catalog.read") && !p.has("erp.catalog.manage")) redirect("/");
  const supabase = await createClient();
  const [rows, products, units, list] = await Promise.all([
    supabase.from("customer_prices").select(CUSTOMER_PRICE_SELECT).eq("is_active", true).order("updated_at", { ascending: false }).limit(5000),
    supabase.from("products").select("id, sku, name, unit_code").eq("is_active", true).order("name").limit(10000),
    supabase.from("units_of_measure").select("code").eq("is_active", true).order("code"),
    supabase.from("product_prices").select(PRICE_COLUMNS).eq("price_list", "lista").eq("is_active", true).limit(20000),
  ]);
  return (
    <CustomerPricesView
      initialRows={(rows.data ?? []) as unknown as CustomerPrice[]}
      listPrices={(list.data ?? []) as PriceRow[]}
      products={(products.data ?? []) as { id: string; sku: string; name: string; unit_code: string }[]}
      units={((units.data ?? []) as { code: string }[]).map((u) => u.code)}
      canManage={p.has("erp.catalog.manage") || p.has("erp.discounts.approve")}
      loadError={!!rows.error}
    />
  );
}
