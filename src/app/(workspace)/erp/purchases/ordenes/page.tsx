import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { PO_SELECT, PURCHASING_PERMS, canSeePurchaseCosts, type PoRow, type PurchaseTotals } from "../shared";
import { PosView } from "./pos-view";
import { getTr } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { TITLES as TAB_TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TAB_TITLES))("Órdenes de compra") };
}


/** Purchase Orders de SPS (ADR-046). Compras las arma, las emite (eso es aprobarlas) y les captura las SIPL. */
export default async function OrdenesPage({ searchParams }: { searchParams: Promise<{ estado?: string }> }) {
  const [sp, user] = await Promise.all([searchParams, getCurrentUser()]);
  const p = user.permissions;
  if (!PURCHASING_PERMS.some((x) => p.has(x))) redirect("/");
  const supabase = await createClient();
  const showCosts = canSeePurchaseCosts(p);
  const [{ data, error }, totals] = await Promise.all([
    supabase.from("purchase_orders").select(PO_SELECT).order("created_at", { ascending: false }).limit(2000),
    showCosts ? supabase.rpc("erp_purchase_totals") : Promise.resolve({ data: null }),
  ]);
  return (
    <PosView
      initialRows={(data ?? []) as unknown as PoRow[]}
      params={{ estado: sp.estado }}
      showCosts={showCosts}
      initialTotals={(totals.data as PurchaseTotals | null)?.po ?? {}}
      canCreate={p.has("erp.purchasing.manage")}
      loadError={!!error}
    />
  );
}
