import { redirect } from "next/navigation";
import { EmptyState } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { PURCHASING_PERMS, SUPPLIER_SELECT, type SupplierRow } from "../shared";
import { SuppliersView, type SupplierOpen } from "./suppliers-view";
import { getTr } from "@/lib/i18n/server";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Proveedores") };
}

const PERMS = PURCHASING_PERMS;

/** Proveedores (Inventory Suppliers / Vendors de SPS) con el molde «Lista» (ADR-106). La misma cuenta marcada como proveedor (ADR-046). */
export default async function ProveedoresPage({ searchParams }: { searchParams: Promise<{ tipo?: string }> }) {
  const tr = await getTr(ERP_PURCHASES);
  const sp = await searchParams;
  const user = await getCurrentUser();
  const p = user.permissions;
  if (!PERMS.some((x) => p.has(x))) redirect("/");
  const supabase = await createClient();
  const [{ data, error }, pos, sipls] = await Promise.all([
    supabase.from("accounts").select(SUPPLIER_SELECT).eq("is_supplier", true).order("legal_name").limit(2000),
    supabase.from("purchase_orders").select("supplier_id").in("status", ["borrador", "por_autorizar", "emitida", "parcial"]).limit(5000),
    supabase.from("supplier_invoices").select("supplier_id").eq("status", "capturada").limit(5000),
  ]);
  // Compras abiertas por proveedor: OC sin cerrar y embarques (SIPL) sin recibir.
  const open: SupplierOpen = {};
  for (const r of (pos.data ?? []) as { supplier_id: string }[]) (open[r.supplier_id] ??= { pos: 0, transit: 0 }).pos++;
  for (const r of (sipls.data ?? []) as { supplier_id: string }[]) (open[r.supplier_id] ??= { pos: 0, transit: 0 }).transit++;
  return (
    <div className="space-y-4">
      <SuppliersView initialRows={(data ?? []) as unknown as SupplierRow[]} open={open} params={{ tipo: sp.tipo }} canEdit={p.has("erp.purchasing.manage")} />
      {error && <EmptyState compact title={tr("No se pudieron cargar los proveedores.")} description={tr("Si acabas de actualizar el sistema, revisa que se hayan corrido las migraciones.")} />}
    </div>
  );
}
