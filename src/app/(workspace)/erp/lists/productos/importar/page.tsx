import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { ImportView, type ImportLog } from "./import-view";
import type { ExistingProduct } from "@/lib/erp/sps-catalog";
import { getTr } from "@/lib/i18n/server";
import { ERP_LISTS } from "@/lib/i18n/phrases/erp-lists";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Importar catálogo desde SPS") };
}

export default async function ImportarCatalogoPage() {
  const tr = await getTr(ERP_LISTS);
  const user = await getCurrentUser();
  if (!user.permissions.has("erp.catalog.manage")) redirect("/erp/lists/productos");

  const supabase = await createClient();
  const [products, imports] = await Promise.all([
    supabase
      .from("products")
      .select(
        "sku, name, aliases, product_type, stock_kind, category, material, collection, finish, origin, thickness_mm, default_length_cm, default_width_cm, color, sps_supplier_name, reorder_min_qty, notes",
      )
      .limit(10000),
    supabase.from("product_imports").select("id, report, file_name, rows_total, inserted, updated, unchanged, created_at").order("created_at", { ascending: false }).limit(10),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title={tr("Importar desde SPS")}
        description={tr("Sube el Excel tal como lo exporta SPS. Antes de guardar ves qué productos son nuevos, cuáles cambian y cuáles parecen repetidos. Se actualiza por SKU, así que importar el mismo archivo otra vez no duplica nada.")}
      />
      <ImportView existing={(products.data ?? []) as ExistingProduct[]} imports={(imports.data ?? []) as ImportLog[]} />
    </div>
  );
}
