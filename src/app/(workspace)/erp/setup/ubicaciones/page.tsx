import { redirect } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { LiveRefresh } from "@/components/realtime/live-refresh";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getLocale } from "@/lib/i18n/server";
import { LocationsView, type Location, type Rack, type Warehouse } from "./locations-view";
import { getTr } from "@/lib/i18n/server";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Ubicaciones") };
}

/** Ubicaciones (Setup → Locations de SPS): las sucursales de MAYA en tarjetas, con su almacén y sus racks. */
export default async function UbicacionesPage({ searchParams }: { searchParams: Promise<{ nueva?: string }> }) {
  const tr = await getTr(ERP_SALES);
  const [{ nueva }, user, locale] = await Promise.all([searchParams, getCurrentUser(), getLocale()]);
  const p = user.permissions;
  const canEdit = p.has("erp.config.manage") || p.has("admin.config.manage");
  if (!canEdit && !p.has("erp.inventory.read") && !p.has("admin.users.read")) redirect("/");
  const supabase = await createClient();
  const [branches, warehouses, racks, terms, stock] = await Promise.all([
    supabase.from("branches").select("id, code, name, legal_name, kind, address_line1, address_line2, city, state, postal_code, country, phone, payment_terms_code, notes, email, website, latitude, longitude, billing_address_line1, billing_address_line2, billing_city_line, is_profit_center, is_active").order("is_active", { ascending: false }).order("code"),
    supabase.from("warehouses").select("id, branch_id, code, name, holds_stock, is_active").order("created_at"),
    supabase.from("warehouse_locations").select("id, warehouse_id, code, name, kind, position, is_active").order("position").order("code"),
    supabase.from("payment_terms").select("code, name").eq("is_active", true).order("position"),
    supabase.from("v_stock_units").select("warehouse_id, qty_on_hand, logistics_status").eq("logistics_status", "recibida").gt("qty_on_hand", 0).limit(20000),
  ]);
  const units: Record<string, number> = {};
  for (const r of (stock.data ?? []) as { warehouse_id: string | null }[]) if (r.warehouse_id) units[r.warehouse_id] = (units[r.warehouse_id] ?? 0) + 1;

  return (
    <div className="space-y-6">
      <LiveRefresh topics={["erp:config"]} />
      <PageHeader title={locale === "en" ? "Locations" : "Ubicaciones"} />
      {branches.error && <Alert tone="danger">{tr("No se pudieron cargar las ubicaciones. Revisa que se haya corrido la migración 20261120120000.")}</Alert>}
      <LocationsView
        key={nueva ?? ""}
        locations={(branches.data ?? []) as Location[]}
        warehouses={(warehouses.data ?? []) as Warehouse[]}
        racks={(racks.data ?? []) as Rack[]}
        terms={(terms.data ?? []) as { code: string; name: string }[]}
        unitsByWarehouse={units}
        canEdit={canEdit}
        startNew={nueva === "1" && canEdit}
      />
    </div>
  );
}
