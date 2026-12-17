import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { ORDER_SELECT, type OrderRow } from "../orders-shared";
import { OrdersView } from "./orders-view";
import type { OrderProgress } from "@/lib/erp/order-progress";
import { getTr } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Pedidos de venta") };
}

const ORDER_PERMS = ["erp.orders.read", "erp.orders.manage", "crm.deals.read", "crm.deals.read_own", "finance.receivables.manage"];

/** Pedidos de venta (All Sale Order / Open Sale Order de SPS). Nacen al aceptar una cotización. */
export default async function PedidosPage({ searchParams }: { searchParams: Promise<{ estado?: string; mias?: string }> }) {
  const [sp, user] = await Promise.all([searchParams, getCurrentUser()]);
  const p = user.permissions;
  if (!ORDER_PERMS.some((x) => p.has(x))) redirect("/");
  const supabase = await createClient();
  const [orders, people, progress] = await Promise.all([
    supabase.from("sales_orders").select(ORDER_SELECT).order("created_at", { ascending: false }).limit(2000),
    supabase.rpc("crm_people"),
    // Avance por pedido (ADR-093). Si la vista aún no existe, la lista se ve sin avance en lugar de fallar.
    supabase.from("sales_order_progress").select("order_id, selection_signed, selection_sent, invoiced, delivered_count, open_deliveries, ready_to_ship"),
  ]);
  const canSeeAll = p.has("erp.orders.read") || p.has("crm.deals.read") || p.has("finance.receivables.manage");
  return (
    <OrdersView
      initialRows={(orders.data ?? []) as unknown as OrderRow[]}
      people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
      initialProgress={Object.fromEntries(((progress.data ?? []) as OrderProgress[]).map(({ order_id, ...p }) => [order_id, p]))}
      userId={user.id}
      topics={canSeeAll ? ["erp:orders:all", ...(p.has("erp.deliveries.manage") || p.has("erp.orders.read") ? ["erp:deliveries:all"] : [])] : [`erp:orders:owner:${user.id}`]}
      params={{ estado: sp.estado, mias: sp.mias }}
      loadError={!!orders.error}
    />
  );
}
