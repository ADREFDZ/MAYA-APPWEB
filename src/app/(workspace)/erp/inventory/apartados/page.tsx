import { redirect } from "next/navigation";
import { Notice } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { HOLD_SELECT, ORDER_SLAB_SELECT, type HoldRow, type OrderSlab } from "../shared";
import { HoldsView } from "./holds-view";
import { getTr } from "@/lib/i18n/server";
import { ERP_INVENTORY } from "@/lib/i18n/phrases/erp-inventory";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Apartados") };
}

/**
 * Apartados (Holds de SPS, ADR-035 y UX-3/ADR-069): pestañas Apartadas, En pedido e Histórico; filtros Mías,
 * Vencen pronto y Vendedora; liberar varias; Gerencia puede pasarlas a otra vendedora.
 */
export default async function ApartadosPage({ searchParams }: { searchParams: Promise<{ vista?: string }> }) {
  const tr = await getTr(ERP_INVENTORY);
  const sp = await searchParams;
  const user = await getCurrentUser();
  const p = user.permissions;
  if (!(p.has("erp.inventory.read") || p.has("erp.inventory.manage") || p.has("erp.holds.manage"))) redirect("/");
  const canReadOrders = ["erp.orders.read", "erp.orders.manage", "crm.deals.read", "crm.deals.read_own"].some((x) => p.has(x));

  const supabase = await createClient();
  const [holds, people, slabs] = await Promise.all([
    supabase.from("stock_holds").select(HOLD_SELECT).order("created_at", { ascending: false }).limit(1000),
    supabase.rpc("crm_people"),
    supabase.from("v_stock_units").select(ORDER_SLAB_SELECT).eq("status", "asignada").limit(2000),
  ]);
  const orderIds = [...new Set(((slabs.data ?? []) as unknown as OrderSlab[]).map((s) => s.alloc_order_id).filter(Boolean))] as string[];
  const orders = canReadOrders && orderIds.length
    ? await supabase.from("sales_orders").select("id, owner_id, secondary_owner_id, project_name, accounts(trade_name, legal_name)").in("id", orderIds)
    : { data: [] };
  const peopleList = (people.data ?? []) as { id: string; name: string; is_seller: boolean }[];

  return (
    <>
      {holds.error && <Notice tone="danger" title={tr("No se pudieron cargar los apartados. Intenta de nuevo.")} />}
      <HoldsView
        initialRows={(holds.data ?? []) as unknown as HoldRow[]}
        initialSlabs={(slabs.data ?? []) as unknown as OrderSlab[]}
        initialOrders={(orders.data ?? []) as unknown as OrderInfoRow[]}
        people={Object.fromEntries(peopleList.map((x) => [x.id, x.name]))}
        sellers={peopleList.filter((x) => x.is_seller).map((x) => ({ id: x.id, name: x.name }))}
        userId={user.id}
        canHold={p.has("erp.holds.manage")}
        releaseAny={p.has("erp.holds.release_any")}
        canExtend={p.has("erp.orders.manage") || p.has("erp.holds.release_any")}
        orderTopic={canReadOrders ? (p.has("erp.orders.read") || p.has("crm.deals.read") ? "erp:orders:all" : `erp:orders:owner:${user.id}`) : null}
        initialTab={sp.vista === "pedido" || sp.vista === "vencen" || sp.vista === "historico" ? sp.vista : "apartadas"}
      />
    </>
  );
}

type OrderInfoRow = { id: string; owner_id: string; secondary_owner_id: string | null; project_name: string | null; accounts: { trade_name: string | null; legal_name: string } | null };
