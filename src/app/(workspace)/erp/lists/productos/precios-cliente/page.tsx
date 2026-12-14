import { redirect } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getLocale } from "@/lib/i18n/server";
import { CustomerPricesView, type CustomerPrice } from "./customer-prices-view";
import { getTr } from "@/lib/i18n/server";
import { ERP_LISTS } from "@/lib/i18n/phrases/erp-lists";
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
  const tr = await getTr(ERP_LISTS);
  const [user, locale] = await Promise.all([getCurrentUser(), getLocale()]);
  const p = user.permissions;
  if (!p.has("erp.catalog.read") && !p.has("erp.catalog.manage")) redirect("/");
  const supabase = await createClient();
  const [rows, products, units] = await Promise.all([
    supabase.from("customer_prices").select("id, account_id, product_id, currency_code, unit_code, price, valid_from, valid_to, notes, is_active, accounts(legal_name, trade_name), products(sku, name, product_type, category, material, collection, thickness_mm)").eq("is_active", true).order("updated_at", { ascending: false }).limit(5000),
    supabase.from("products").select("id, sku, name, unit_code").eq("is_active", true).order("name").limit(10000),
    supabase.from("units_of_measure").select("code").eq("is_active", true).order("code"),
  ]);
  return (
    <div className="space-y-6">
      <PageHeader title={locale === "en" ? "Customer Price List" : "Precios por cliente"} description={tr("Precio especial de un producto para un cliente. Al cotizarle, la línea toma este precio antes que la lista.")} />
      {rows.error && <Alert tone="danger">{tr("No se pudieron cargar los precios por cliente. Revisa que se haya corrido la migración 20261119120000.")}</Alert>}
      <CustomerPricesView
        initialRows={(rows.data ?? []) as unknown as CustomerPrice[]}
        products={(products.data ?? []) as { id: string; sku: string; name: string; unit_code: string }[]}
        units={((units.data ?? []) as { code: string }[]).map((u) => u.code)}
        canManage={p.has("erp.catalog.manage") || p.has("erp.discounts.approve")}
      />
    </div>
  );
}
