import { redirect } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getLocale } from "@/lib/i18n/server";
import { DELIVERY_SELECT, type DeliveryRow } from "../deliveries-shared";
import { DeliveriesView } from "./deliveries-view";
import { getTr } from "@/lib/i18n/server";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
import type { Metadata } from "next";
import { TITLES as TAB_TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TAB_TITLES))("Remisiones") };
}

const PERMS = ["erp.orders.read", "erp.orders.manage", "erp.deliveries.manage", "finance.receivables.manage", "crm.deals.read", "crm.deals.read_own"];
const TITLES: Record<string, [string, string]> = {
  por_surtir: ["Por surtir", "Pick Tickets"],
  surtida: ["Listas para salir", "Ready to ship"],
  entregada: ["Entregadas", "Fulfilled Delivery Slips"],
};

/** Delivery Slips de SPS: hojas de surtido y remisiones. Almacén trabaja desde aquí. */
export default async function RemisionesPage({ searchParams }: { searchParams: Promise<{ estado?: string }> }) {
  const tr = await getTr(ERP_SALES);
  const sp = await searchParams;
  const [user, locale] = await Promise.all([getCurrentUser(), getLocale()]);
  const p = user.permissions;
  if (!PERMS.some((x) => p.has(x))) redirect("/");
  const supabase = await createClient();
  const [rows, people] = await Promise.all([
    supabase.from("sales_deliveries").select(DELIVERY_SELECT).order("created_at", { ascending: false }).limit(2000),
    supabase.rpc("crm_people"),
  ]);
  const estado = sp.estado && TITLES[sp.estado] ? sp.estado : null;
  const en = locale === "en";
  return (
    <div className="space-y-5">
      <PageHeader title={estado ? TITLES[estado][en ? 1 : 0] : en ? "All Delivery Slips" : tr("Hojas de surtido y remisiones")} />
      {rows.error && <Alert tone="danger">{tr("No se pudieron cargar las remisiones. Si es la primera vez, falta correr la migración de surtido y remisión.")}</Alert>}
      <DeliveriesView
        key={estado ?? "todas"}
        initialRows={(rows.data ?? []) as unknown as DeliveryRow[]}
        people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
        estado={estado}
        topic={p.has("erp.deliveries.manage") || p.has("erp.orders.read") ? "erp:deliveries:all" : `erp:orders:owner:${user.id}`}
      />
    </div>
  );
}
