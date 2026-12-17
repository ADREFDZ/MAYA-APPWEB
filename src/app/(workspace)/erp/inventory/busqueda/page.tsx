import { redirect } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getLocale } from "@/lib/i18n/server";
import { InventoryView } from "../inventory-view";
import { STOCK_SELECT, type ProductInfo, type StockRow } from "../shared";
import { getTr } from "@/lib/i18n/server";
import { ERP_INVENTORY } from "@/lib/i18n/phrases/erp-inventory";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Búsqueda de inventario") };
}

export default async function InventarioPage({ searchParams }: { searchParams: Promise<{ filtro?: string; vista?: string; placa?: string; tipo?: string; almacen?: string; q?: string }> }) {
  const tr = await getTr(ERP_INVENTORY);
  const sp = await searchParams;
  const [user, locale] = await Promise.all([getCurrentUser(), getLocale()]);
  const en = locale === "en";
  const canRead = user.permissions.has("erp.inventory.read") || user.permissions.has("erp.inventory.manage");
  if (!canRead) redirect("/");
  const canManage = user.permissions.has("erp.inventory.manage");

  const supabase = await createClient();
  const [stock, products, warehouses, locations, suppliers, catalog, people] = await Promise.all([
    supabase.from("v_stock_units").select(STOCK_SELECT).order("created_at", { ascending: false }).limit(5000),
    canManage ? supabase.from("products").select("id, sku, name, unit_code, product_type").eq("is_active", true).order("name").limit(2000) : null,
    supabase.from("warehouses").select("id, code, name").eq("is_active", true).eq("holds_stock", true).order("code"),
    supabase.from("warehouse_locations").select("id, code, name, warehouse_id").eq("is_active", true).order("position").order("code"),
    canManage ? supabase.from("accounts").select("id, legal_name").eq("is_supplier", true).eq("is_active", true).order("legal_name").limit(500) : null,
    supabase.from("products").select("id, stock_kind, category, origin, color, collection, aliases, image_path").limit(5000),
    supabase.rpc("crm_people"),
  ]);
  const { data: currencies } = await supabase.from("currencies").select("code").eq("is_active", true).order("code");

  return (
    <div className="space-y-6">
      <PageHeader
        title={en ? "Current Inventory Search" : tr("Búsqueda de inventario")}
        description={en ? "Search by material, serial or block (or scan a barcode). Tap a status to filter; select slabs to hold them or add them to a quote." : tr("Busca por material, serie o bloque (o escanea el código). Toca un estado para filtrar; elige placas para apartarlas o agregarlas a una cotización.")}
      />
      {stock.error && <Alert tone="danger">{tr("No se pudo cargar el inventario. Intenta de nuevo.")}</Alert>}
      <InventoryView
        key={`${sp.filtro ?? ""}-${sp.vista ?? ""}-${sp.tipo ?? ""}-${sp.almacen ?? ""}-${sp.q ?? ""}`}
        initialRows={(stock.data ?? []) as unknown as StockRow[]}
        catalog={(catalog.data ?? []) as unknown as ProductInfo[]}
        products={(products?.data ?? []).map((p) => ({ id: p.id as string, sku: p.sku as string, name: p.name as string, unit_code: p.unit_code as string }))}
        warehouses={(warehouses.data ?? []).map((w) => ({ value: w.id as string, label: `${w.code} · ${w.name}` }))}
        locations={(locations.data ?? []).map((l) => ({ id: l.id as string, code: l.code as string, name: (l.name as string | null) ?? null, warehouse_id: l.warehouse_id as string }))}
        suppliers={(suppliers?.data ?? []).map((s) => ({ value: s.id as string, label: s.legal_name as string }))}
        currencies={(currencies ?? []).map((c) => c.code as string)}
        canManage={canManage}
        canQuote={user.permissions.has("erp.orders.manage")}
        people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
        initialQuery={typeof sp.q === "string" ? sp.q.slice(0, 80) : ""}
        canSeeCosts={user.permissions.has("finance.costs.read")}
        perms={{
          userId: user.id,
          hold: user.permissions.has("erp.holds.manage"),
          releaseAny: user.permissions.has("erp.holds.release_any"),
          adjust: user.permissions.has("erp.inventory.adjust"),
          approve: user.permissions.has("erp.inventory.approve"),
        }}
        initialFilter={sp.filtro === "transito" || sp.filtro === "todas" || sp.filtro === "agotadas" ? sp.filtro : "existencia"}
        initialView={sp.vista === "placas" || sp.filtro || sp.tipo || sp.almacen ? "placa" : "material"}
        initialType={sp.tipo && /^[a-z_]{2,20}$/.test(sp.tipo) ? sp.tipo : null}
        initialWarehouse={sp.almacen && /^[A-Za-z0-9_-]{1,30}$/.test(sp.almacen) ? sp.almacen : null}
        initialOpenId={sp.placa && /^[0-9a-f-]{36}$/.test(sp.placa) ? sp.placa : null}
      />
    </div>
  );
}
