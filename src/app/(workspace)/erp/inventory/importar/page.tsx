import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import type { CatalogRef, ExistingUnit } from "@/lib/erp/sps-inventory";
import { StockImportView, type StockImportLog } from "./stock-import-view";
import { getTr } from "@/lib/i18n/server";
import { ERP_INVENTORY } from "@/lib/i18n/phrases/erp-inventory";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Importar inventario desde SPS") };
}

export default async function ImportarInventarioPage() {
  const tr = await getTr(ERP_INVENTORY);
  const user = await getCurrentUser();
  if (!user.permissions.has("erp.inventory.manage")) redirect("/erp/inventory/busqueda");

  const supabase = await createClient();
  const [products, units, imports] = await Promise.all([
    supabase.from("products").select("sku, unit_code").limit(10000),
    supabase.from("v_stock_units").select("serial, sku, qty_on_hand, block, bundle, barcode, received_on, supplier_ref").limit(20000),
    supabase.from("stock_imports").select("id, file_name, rows_total, inserted, updated, unchanged, skipped, created_at").order("created_at", { ascending: false }).limit(10),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title={tr("Importar placas desde SPS")}
        description={tr("Sube el reporte de existencias de SPS. Antes de guardar ves qué placas son nuevas, cuáles cambian y cuáles no se pueden importar. Se actualiza por serie, así que subir el reporte otra vez no duplica placas: si la cantidad cambió, se registra un ajuste en la bitácora.")}
      />
      <StockImportView
        catalog={(products.data ?? []) as CatalogRef[]}
        existing={(units.data ?? []) as ExistingUnit[]}
        imports={(imports.data ?? []) as StockImportLog[]}
        canSeeCosts={user.permissions.has("finance.costs.read")}
      />
    </div>
  );
}
