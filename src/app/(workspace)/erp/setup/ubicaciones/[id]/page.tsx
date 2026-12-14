import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import type { Location, Rack, Warehouse } from "../locations-view";
import { LocationDetail } from "./location-detail";
import { getTr } from "@/lib/i18n/server";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Ubicación") };
}

/** Ficha de la ubicación (View Location de SPS): datos, contactos, valores por defecto y pestañas. */
export default async function LocationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await getCurrentUser();
  const p = user.permissions;
  const canEdit = p.has("erp.config.manage") || p.has("admin.config.manage");
  if (!canEdit && !p.has("erp.inventory.read") && !p.has("admin.users.read")) redirect("/");
  const supabase = await createClient();
  const { data: loc } = await supabase.from("branches").select("*").eq("id", id).maybeSingle();
  if (!loc) notFound();
  const [warehouses, terms, users] = await Promise.all([
    supabase.from("warehouses").select("id, branch_id, code, name, holds_stock, is_active").eq("branch_id", id).order("created_at"),
    supabase.from("payment_terms").select("code, name").eq("is_active", true).order("position"),
    supabase.from("profiles").select("id, full_name, email, is_active, user_roles(roles(name))").eq("branch_id", id).order("full_name"),
  ]);
  const wh = ((warehouses.data ?? []) as Warehouse[])[0];
  const { data: racks } = wh ? await supabase.from("warehouse_locations").select("id, warehouse_id, code, name, kind, position, is_active").eq("warehouse_id", wh.id).order("position").order("code") : { data: [] };
  return (
    <LocationDetail
      location={loc as Location}
      warehouse={wh}
      racks={(racks ?? []) as Rack[]}
      terms={(terms.data ?? []) as { code: string; name: string }[]}
      users={((users.data ?? []) as unknown as { id: string; full_name: string | null; email: string; is_active: boolean; user_roles: { roles: { name: string } | null }[] }[]).map((u) => ({
        id: u.id, name: u.full_name || "Sin nombre", email: u.email, active: u.is_active, roles: u.user_roles.flatMap((r) => (r.roles ? [r.roles.name] : [])),
      }))}
      canEdit={canEdit}
    />
  );
}
