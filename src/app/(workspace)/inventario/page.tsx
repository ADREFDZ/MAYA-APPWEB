import { redirect } from "next/navigation";
import { Alert, ButtonLink, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { InventoryView } from "./inventory-view";
import { STOCK_SELECT, type StockRow } from "./shared";

export const metadata = { title: "Inventario por placa" };

export default async function InventarioPage() {
  const user = await getCurrentUser();
  const canRead = user.permissions.has("erp.inventory.read") || user.permissions.has("erp.inventory.manage");
  if (!canRead) redirect("/");
  const canManage = user.permissions.has("erp.inventory.manage");

  const supabase = await createClient();
  const [stock, products, warehouses, locations, suppliers] = await Promise.all([
    supabase.from("v_stock_units").select(STOCK_SELECT).order("created_at", { ascending: false }).limit(5000),
    canManage ? supabase.from("products").select("id, sku, name, unit_code, product_type").eq("is_active", true).order("name").limit(2000) : null,
    supabase.from("warehouses").select("id, code, name").eq("is_active", true).eq("holds_stock", true).order("code"),
    supabase.from("warehouse_locations").select("id, code, name, warehouse_id").eq("is_active", true).order("position").order("code"),
    canManage ? supabase.from("accounts").select("id, legal_name").eq("is_supplier", true).eq("is_active", true).order("legal_name").limit(500) : null,
  ]);
  const { data: currencies } = await supabase.from("currencies").select("code").eq("is_active", true).order("code");

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="ERP · Fase 1"
        title="Inventario por placa"
        description="Cada placa con su serie, bloque, bundle, medidas y ubicación. La existencia se calcula de la bitácora de movimientos."
        actions={
          <div className="flex flex-wrap gap-2">
            {canManage && <ButtonLink href="/inventario/importar" variant="secondary">Importar desde SPS</ButtonLink>}
            <ButtonLink href="/inventario/bitacora" variant="secondary">Bitácora de movimientos</ButtonLink>
          </div>
        }
      />
      {stock.error && <Alert tone="danger">No se pudo cargar el inventario. Intenta de nuevo.</Alert>}
      <InventoryView
        initialRows={(stock.data ?? []) as unknown as StockRow[]}
        products={(products?.data ?? []).map((p) => ({ id: p.id as string, sku: p.sku as string, name: p.name as string, unit_code: p.unit_code as string }))}
        warehouses={(warehouses.data ?? []).map((w) => ({ value: w.id as string, label: `${w.code} · ${w.name}` }))}
        locations={(locations.data ?? []).map((l) => ({ id: l.id as string, code: l.code as string, name: (l.name as string | null) ?? null, warehouse_id: l.warehouse_id as string }))}
        suppliers={(suppliers?.data ?? []).map((s) => ({ value: s.id as string, label: s.legal_name as string }))}
        currencies={(currencies ?? []).map((c) => c.code as string)}
        canManage={canManage}
        canSeeCosts={user.permissions.has("finance.costs.read")}
      />
    </div>
  );
}
