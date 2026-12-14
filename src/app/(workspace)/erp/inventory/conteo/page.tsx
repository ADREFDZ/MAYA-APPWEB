import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { LiveRefresh } from "@/components/realtime/live-refresh";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { CountsView, type CountRow } from "./counts-view";
import { getTr } from "@/lib/i18n/server";
import { ERP_INVENTORY } from "@/lib/i18n/phrases/erp-inventory";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Conteo físico") };
}
const READERS = ["erp.inventory.read", "erp.inventory.manage", "erp.inventory.adjust", "erp.inventory.approve"];

/** Conteo físico (Physical Count de SPS): mensual, con el lector de códigos de barras. */
export default async function ConteoPage() {
  const tr = await getTr(ERP_INVENTORY);
  const user = await getCurrentUser();
  const p = user.permissions;
  if (!READERS.some((x) => p.has(x))) redirect("/");
  const supabase = await createClient();
  const [counts, warehouses, products, people] = await Promise.all([
    supabase
      .from("inventory_counts")
      .select("id, folio, warehouse_id, product_id, status, notes, expected_units, started_at, started_by, closed_at, closed_by, warehouses(code, name), products(sku, name), inventory_count_scans(count)")
      .order("started_at", { ascending: false })
      .limit(200),
    supabase.from("warehouses").select("id, code, name").eq("is_active", true).eq("holds_stock", true).order("code"),
    supabase.from("products").select("id, sku, name").eq("is_active", true).eq("stock_kind", "existencia").order("name").limit(5000),
    supabase.rpc("crm_people"),
  ]);
  return (
    <div className="space-y-6">
      <LiveRefresh topics={["erp:inventory"]} />
      <PageHeader
        title={tr("Conteo físico")}
        description={tr("Abre un conteo, escanea cada placa con el lector y ciérralo: lo que no aparezca se propone como ajuste para que Gerencia lo apruebe. Nada se descuenta solo.")}
      />
      <CountsView
        counts={(counts.data ?? []) as unknown as CountRow[]}
        warehouses={(warehouses.data ?? []).map((w) => ({ value: w.id as string, label: `${w.code} · ${w.name}` }))}
        products={(products.data ?? []).map((x) => ({ value: x.id as string, label: `${x.name} · ${x.sku}` }))}
        people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
        canCount={p.has("erp.inventory.manage") || p.has("erp.inventory.adjust")}
      />
    </div>
  );
}
