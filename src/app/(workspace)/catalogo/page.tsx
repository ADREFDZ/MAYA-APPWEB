import { redirect } from "next/navigation";
import { Alert, ButtonLink, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { ProductsView } from "./products-view";
import { PRICE_COLUMNS, PRODUCT_COLUMNS } from "./shared";
import type { PriceRow, ProductRow, StockRow } from "./actions";

export const metadata = { title: "Catálogo de productos" };

const READERS = ["erp.catalog.read", "erp.catalog.manage", "erp.inventory.read", "erp.inventory.manage"];

export default async function CatalogoPage() {
  const user = await getCurrentUser();
  if (!READERS.some((p) => user.permissions.has(p))) redirect("/");
  const canSeePrices = user.permissions.has("erp.catalog.read") || user.permissions.has("erp.catalog.manage");
  const canManage = user.permissions.has("erp.catalog.manage");

  const supabase = await createClient();
  const [products, prices, stock, units, currencies] = await Promise.all([
    supabase.from("products").select(PRODUCT_COLUMNS).order("name").limit(5000),
    canSeePrices
      ? supabase.from("product_prices").select(PRICE_COLUMNS).eq("is_active", true).limit(10000)
      : Promise.resolve({ data: [] as PriceRow[], error: null }),
    supabase.rpc("erp_product_stock"),
    supabase.from("units_of_measure").select("code, name").eq("is_active", true).order("code"),
    supabase.from("currencies").select("code").eq("is_active", true).order("code"),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="ERP · Catálogo"
        title="Productos"
        description="Cada material con sus datos y su precio de lista. El estado sale de la existencia: con existencia, por resurtir, sin existencia o sobre pedido."
        actions={canManage ? <ButtonLink href="/catalogo/importar" variant="secondary">Importar desde SPS</ButtonLink> : undefined}
      />
      {products.error && <Alert tone="danger">No se pudo cargar el catálogo. Intenta de nuevo.</Alert>}
      <ProductsView
        initialProducts={(products.data ?? []) as ProductRow[]}
        initialPrices={(prices.data ?? []) as PriceRow[]}
        initialStock={(stock.data ?? []) as StockRow[]}
        units={(units.data ?? []).map((u) => ({ value: u.code as string, label: `${u.code} · ${u.name}` }))}
        currencies={(currencies.data ?? []).map((c) => c.code as string)}
        canManage={canManage}
        canSeePrices={canSeePrices}
        canSeeInventory={user.permissions.has("erp.inventory.read") || user.permissions.has("erp.inventory.manage")}
      />
    </div>
  );
}
