import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { DELIVERY_SELECT, type DeliveryRow } from "../deliveries-shared";
import { DeliveriesView } from "./deliveries-view";
import { getTr } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { TITLES as TAB_TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TAB_TITLES))("Remisiones") };
}

const PERMS = ["erp.orders.read", "erp.orders.manage", "erp.deliveries.manage", "finance.receivables.manage", "crm.deals.read", "crm.deals.read_own"];

/** Delivery Slips de SPS: hojas de surtido y remisiones. Almacén trabaja desde aquí. */
export default async function RemisionesPage({ searchParams }: { searchParams: Promise<{ estado?: string }> }) {
  const [sp, user] = await Promise.all([searchParams, getCurrentUser()]);
  const p = user.permissions;
  if (!PERMS.some((x) => p.has(x))) redirect("/");
  const supabase = await createClient();
  const [rows, people] = await Promise.all([
    supabase.from("sales_deliveries").select(DELIVERY_SELECT).order("created_at", { ascending: false }).limit(2000),
    supabase.rpc("crm_people"),
  ]);
  return (
    <DeliveriesView
      initialRows={(rows.data ?? []) as unknown as DeliveryRow[]}
      people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
      params={{ estado: sp.estado }}
      topic={p.has("erp.deliveries.manage") || p.has("erp.orders.read") ? "erp:deliveries:all" : `erp:orders:owner:${user.id}`}
      loadError={!!rows.error}
    />
  );
}
