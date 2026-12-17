import type { MaterialTax } from "@/lib/erp/tax";
import { redirect } from "next/navigation";
import { Alert } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { ProductsView } from "./products-view";
import { PRICE_COLUMNS, PRODUCT_COLUMNS } from "./shared";
import { PRODUCT_TYPES, type ProductType } from "@/lib/erp/inventory";
import type { PriceRow, ProductRow, SkuCode, StockRow } from "./actions";
import { getTr } from "@/lib/i18n/server";
import { ERP_LISTS } from "@/lib/i18n/phrases/erp-lists";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Catálogo de productos") };
}

const READERS = ["erp.catalog.read", "erp.catalog.manage", "erp.inventory.read", "erp.inventory.manage"];

export default async function CatalogoPage({ searchParams }: { searchParams: Promise<{ kind?: string; nuevo?: string; tipo?: string; q?: string; falta?: string; categoria?: string }> }) {
  const tr = await getTr(ERP_LISTS);
  const { kind, nuevo, tipo, q, falta, categoria } = await searchParams;
  const user = await getCurrentUser();
  if (!READERS.some((p) => user.permissions.has(p))) redirect("/");
  const canSeePrices = user.permissions.has("erp.catalog.read") || user.permissions.has("erp.catalog.manage");
  const canManage = user.permissions.has("erp.catalog.manage");

  const supabase = await createClient();
  const [products, prices, stock, units, currencies, skuCodes, fractions, taxDefaults] = await Promise.all([
    supabase.from("products").select(PRODUCT_COLUMNS).order("name").limit(5000),
    canSeePrices
      ? supabase.from("product_prices").select(PRICE_COLUMNS).eq("is_active", true).limit(10000)
      : Promise.resolve({ data: [] as PriceRow[], error: null }),
    supabase.rpc("erp_product_stock"),
    supabase.from("units_of_measure").select("code, name").eq("is_active", true).order("code"),
    supabase.from("currencies").select("code").eq("is_active", true).order("code"),
    canManage ? supabase.from("sku_codes").select("kind, code, name").eq("is_active", true).order("kind").order("position") : null,
    supabase.from("tariff_fractions").select("code, description, igi_rate").eq("is_active", true).order("position").order("code"),
    supabase.from("material_tax_defaults").select("material, sat_product_key, sat_description, tariff_code, confirmed").order("position"),
  ]);

  return (
    <div className="space-y-4">
      {products.error && <Alert tone="danger">{tr("No se pudo cargar el catálogo. Intenta de nuevo.")}</Alert>}
      <ProductsView
        key={`${kind ?? ""}-${nuevo ?? ""}-${tipo ?? ""}-${q ?? ""}-${falta ?? ""}-${categoria ?? ""}`}
        initialCategory={(categoria ?? "").slice(0, 100)}
        initialMissing={falta === "precio" || falta === "foto" || falta === "categoria" || falta === "sat" || falta === "fraccion" ? falta : ""}
        initialType={tipo && (PRODUCT_TYPES as readonly string[]).includes(tipo) ? (tipo as ProductType) : "todos"}
        initialQuery={(q ?? "").slice(0, 100)}
        initialNew={nuevo === "1" && canManage}
        skuCodes={(skuCodes?.data ?? []) as SkuCode[]}
        fractions={(fractions.data ?? []) as { code: string; description: string; igi_rate: number }[]}
        taxDefaults={(taxDefaults.data ?? []) as MaterialTax[]}
        initialKind={kind === "existencia" || kind === "sobre_pedido" || kind === "insumo" || kind === "archivados" ? kind : "todos"}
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
