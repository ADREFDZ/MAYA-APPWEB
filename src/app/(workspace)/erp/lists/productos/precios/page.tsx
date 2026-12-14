import { redirect } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getLocale } from "@/lib/i18n/server";
import { PRICE_COLUMNS } from "../shared";
import type { PriceRow } from "../actions";
import { PriceListView, type PriceProduct } from "./price-list-view";
import { getTr } from "@/lib/i18n/server";
import { ERP_LISTS } from "@/lib/i18n/phrases/erp-lists";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Lista de precios") };
}

/** Lista de precios (Price List de SPS): precio de lista de cada producto, en MXN y USD. */
export default async function PreciosPage() {
  const tr = await getTr(ERP_LISTS);
  const [user, locale] = await Promise.all([getCurrentUser(), getLocale()]);
  const p = user.permissions;
  if (!p.has("erp.catalog.read") && !p.has("erp.catalog.manage")) redirect("/");
  const supabase = await createClient();
  const [products, prices] = await Promise.all([
    supabase.from("products").select("id, sku, name, aliases, category, material, product_type, stock_kind, collection, sps_supplier_name, unit_code").eq("is_active", true).order("name").limit(10000),
    supabase.from("product_prices").select(PRICE_COLUMNS).eq("price_list", "lista").eq("is_active", true).limit(20000),
  ]);
  return (
    <div className="space-y-6">
      <PageHeader title={locale === "en" ? "Price List" : "Lista de precios"} description={tr("Precio de lista (Retail en SPS) por producto, sin IVA. La cotización lo toma en la moneda que se cotiza.")} />
      {(products.error || prices.error) && <Alert tone="danger">{tr("No se pudo cargar la lista de precios. Si acabas de actualizar el sistema, revisa que se hayan corrido las migraciones.")}</Alert>}
      <PriceListView
        products={(products.data ?? []) as PriceProduct[]}
        initialPrices={(prices.data ?? []) as PriceRow[]}
        canManage={p.has("erp.catalog.manage")}
      />
    </div>
  );
}
