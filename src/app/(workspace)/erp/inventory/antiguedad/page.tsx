import { redirect } from "next/navigation";
import { LiveRefresh } from "@/components/realtime/live-refresh";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { AgingView, type AgingProduct, type AgingUnit } from "./aging-view";
import { getTr } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Antigüedad de inventario") };
}

/** Antigüedad del inventario (Inventory Aging de SPS): días desde que se recibió cada placa, por producto. */
export default async function AntiguedadPage() {
  const user = await getCurrentUser();
  const p = user.permissions;
  if (!(p.has("erp.inventory.read") || p.has("erp.inventory.manage"))) redirect("/");
  const canSeeCosts = p.has("finance.costs.read");
  const supabase = await createClient();
  const [{ data }, { data: products }] = await Promise.all([
    supabase
      .from("v_stock_units")
      .select("id, product_id, product_name, sku, unit_code, product_type, received_on, created_at, qty_on_hand, status, warehouse_code")
      .eq("logistics_status", "recibida")
      .in("status", ["disponible", "apartada", "asignada"])
      .gt("qty_on_hand", 0)
      .limit(20000),
    supabase.from("products").select("id, origin, image_path").limit(5000),
  ]);
  const units = (data ?? []) as unknown as AgingUnit[];
  let costs: Record<string, { landed: number; currency: string }> = {};
  if (canSeeCosts && units.length) {
    const { data: c } = await supabase.from("stock_unit_costs").select("stock_unit_id, landed_cost, currency_code").limit(20000);
    costs = Object.fromEntries((c ?? []).filter((x) => x.landed_cost != null).map((x) => [x.stock_unit_id as string, { landed: Number(x.landed_cost), currency: x.currency_code as string }]));
  }
  return (
    <>
      <LiveRefresh topics={["erp:inventory"]} />
      <AgingView units={units} products={(products ?? []) as AgingProduct[]} costs={canSeeCosts ? costs : null} />
    </>
  );
}
