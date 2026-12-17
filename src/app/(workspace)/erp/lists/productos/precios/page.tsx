import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { PRICE_COLUMNS } from "../shared";
import type { PriceRow } from "../actions";
import { PriceListView, type PriceProduct, type View } from "./price-list-view";
import { toPricing } from "@/lib/erp/pricing";
import { getTr } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Lista de precios") };
}

/** Lista de precios (Price List de SPS): precio de lista de cada producto, en MXN y USD. ?precio=con|sin|bajo abre esa pestaña. */
export default async function PreciosPage({ searchParams }: { searchParams: Promise<{ precio?: string }> }) {
  const [user, sp] = await Promise.all([getCurrentUser(), searchParams]);
  const p = user.permissions;
  if (!p.has("erp.catalog.read") && !p.has("erp.catalog.manage")) redirect("/");
  const supabase = await createClient();
  const [products, prices] = await Promise.all([
    supabase.from("products").select("id, sku, name, aliases, category, material, product_type, stock_kind, collection, sps_supplier_name, unit_code, image_path").eq("is_active", true).order("name").limit(10000),
    supabase.from("product_prices").select(PRICE_COLUMNS).eq("price_list", "lista").eq("is_active", true).limit(20000),
  ]);
  // Margen contra el costo final (ADR-116): solo quien ve costos.
  const canSeeCosts = p.has("finance.costs.read");
  const pr = canSeeCosts ? await supabase.rpc("erp_product_pricing", { p_ids: null }) : null;
  const pricing = pr && !pr.error ? Object.fromEntries(((pr.data ?? []) as Record<string, unknown>[]).map((r) => { const x = toPricing(r); return [x.product_id, x]; })) : null;
  const initialView: View = sp.precio === "con" || sp.precio === "sin" || (sp.precio === "bajo" && pricing) ? (sp.precio as View) : "todos";
  return (
    <PriceListView
      products={(products.data ?? []) as PriceProduct[]}
      initialPrices={(prices.data ?? []) as PriceRow[]}
      canManage={p.has("erp.catalog.manage")}
      loadError={!!(products.error || prices.error)}
      initialView={initialView}
      pricing={pricing}
    />
  );
}
