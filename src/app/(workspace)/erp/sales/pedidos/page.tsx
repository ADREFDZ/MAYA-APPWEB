import { redirect } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getLocale } from "@/lib/i18n/server";
import { ORDER_SELECT, type OrderRow } from "../orders-shared";
import { OrdersView } from "./orders-view";
import { getTr } from "@/lib/i18n/server";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Pedidos de venta") };
}

const ORDER_PERMS = ["erp.orders.read", "erp.orders.manage", "crm.deals.read", "crm.deals.read_own", "finance.receivables.manage"];

/** Pedidos de venta (All Sale Order / Open Sale Order de SPS). Nacen al aceptar una cotización. */
export default async function PedidosPage({ searchParams }: { searchParams: Promise<{ estado?: string; mias?: string }> }) {
  const tr = await getTr(ERP_SALES);
  const sp = await searchParams;
  const [user, locale] = await Promise.all([getCurrentUser(), getLocale()]);
  const p = user.permissions;
  if (!ORDER_PERMS.some((x) => p.has(x))) redirect("/");
  const supabase = await createClient();
  const [orders, people, warehouses] = await Promise.all([
    supabase.from("sales_orders").select(ORDER_SELECT).order("created_at", { ascending: false }).limit(2000),
    supabase.rpc("crm_people"),
    supabase.from("warehouses").select("id, code").order("code"),
  ]);
  const canSeeAll = p.has("erp.orders.read") || p.has("crm.deals.read") || p.has("finance.receivables.manage");
  const en = locale === "en";
  const estado = ["abiertos", "cerrados", "cancelados"].includes(sp.estado ?? "") ? sp.estado! : null;
  const TITLES: Record<string, [string, string]> = { abiertos: ["Pedidos abiertos", "Open SOs"], cerrados: ["Pedidos cerrados", "Closed SOs"], cancelados: ["Pedidos cancelados", "Voided SOs"] };
  const title = estado ? TITLES[estado][en ? 1 : 0] : sp.mias === "1" ? (en ? "My Sale Order" : "Mis pedidos") : en ? "Sale Order" : "Pedidos de venta";
  return (
    <div className="space-y-6">
      <PageHeader title={title} description={tr("Un pedido nace al aceptar la cotización; con el primer anticipo queda confirmado.")} />
      {orders.error && <Alert tone="danger">{tr("No se pudieron cargar los pedidos. Si es la primera vez, falta correr la migración de pedidos.")}</Alert>}
      <OrdersView
        key={`${sp.estado ?? ""}-${sp.mias ?? ""}`}
        initialRows={(orders.data ?? []) as unknown as OrderRow[]}
        people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
        warehouses={Object.fromEntries(((warehouses.data ?? []) as { id: string; code: string }[]).map((w) => [w.id, w.code]))}
        userId={user.id}
        topic={canSeeAll ? "erp:orders:all" : `erp:orders:owner:${user.id}`}
        estado={estado}
        onlyMine={sp.mias === "1"}
      />
    </div>
  );
}
