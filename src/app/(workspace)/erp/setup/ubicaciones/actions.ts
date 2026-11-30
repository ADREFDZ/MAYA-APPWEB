"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { friendlyDbError } from "@/lib/erp/inventory";

export type Result = { ok: true } | { ok: false; error: string };

async function canConfig() {
  const u = await getCurrentUser();
  return u.permissions.has("erp.config.manage") || u.permissions.has("admin.config.manage");
}
const opt = (max: number) => z.preprocess((v) => (v === "" || v === undefined ? null : v), z.string().trim().max(max).nullable());

const locationSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,20}$/, "Nombre corto: 2 a 20 letras, números o guiones"),
  name: z.string().trim().min(2, "Escribe el nombre").max(120),
  legal_name: opt(200),
  kind: z.enum(["centro_distribucion", "showroom", "bodega", "consignacion"]),
  address_line1: opt(200),
  address_line2: opt(200),
  city: opt(80),
  state: opt(80),
  postal_code: z.preprocess((v) => (v === "" ? null : v), z.string().regex(/^[0-9]{5}$/, "Código postal de 5 dígitos").nullable()),
  country: z.string().trim().min(2).max(60).default("México"),
  phone: opt(30),
  payment_terms_code: opt(30),
  notes: opt(1000),
  email: z.preprocess((v) => (v === "" ? null : v), z.string().trim().email("Correo inválido").max(120).nullable()),
  website: opt(120),
  latitude: z.preprocess((v) => (v === "" || v === null ? null : Number(v)), z.number().min(-90).max(90).nullable()),
  longitude: z.preprocess((v) => (v === "" || v === null ? null : Number(v)), z.number().min(-180).max(180).nullable()),
  billing_address_line1: opt(200),
  billing_address_line2: opt(200),
  billing_city_line: opt(200),
  is_profit_center: z.boolean(),
  is_active: z.boolean(),
  holds_stock: z.boolean(),
});

/**
 * Alta o cambio de una ubicación (Location de SPS). Cada ubicación tiene su almacén: se crea con ella y guarda
 * si maneja inventario. Una ubicación no se borra: se desactiva.
 */
export async function saveLocation(id: string | null, values: Record<string, unknown>): Promise<Result> {
  if (!(await canConfig())) return { ok: false, error: "No tienes permiso para configurar ubicaciones." };
  if (id && !z.uuid().safeParse(id).success) return { ok: false, error: "Ubicación inválida." };
  const parsed = locationSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa los datos." };
  const { holds_stock, ...branch } = parsed.data;
  const supabase = await createClient();
  const q = id ? supabase.from("branches").update(branch).eq("id", id).select("id").single() : supabase.from("branches").insert(branch).select("id").single();
  const { data, error } = await q;
  if (error || !data) return { ok: false, error: error?.code === "23505" ? "Ya existe una ubicación con ese nombre corto." : friendlyDbError(error, "No se pudo guardar la ubicación.") };

  const whKind = branch.kind === "centro_distribucion" || branch.kind === "bodega" ? "cedis" : "showroom";
  const { data: wh } = await supabase.from("warehouses").select("id").eq("branch_id", data.id).order("created_at").limit(1).maybeSingle();
  const whRow = { holds_stock, is_active: branch.is_active, kind: whKind };
  const { error: e2 } = wh
    ? await supabase.from("warehouses").update(whRow).eq("id", wh.id)
    : await supabase.from("warehouses").insert({ ...whRow, branch_id: data.id, code: branch.code.replace(/-/g, "_"), name: branch.name });
  if (e2) return { ok: false, error: friendlyDbError(e2, "Se guardó la ubicación pero no su almacén.") };
  return { ok: true };
}

const rackSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{1,30}$/, "Código: letras, números o guiones (ej. R-01)"),
  name: opt(80),
  kind: z.enum(["rack", "zona", "patio", "exhibicion", "cuarentena"]),
});

/** Rack, zona o patio dentro del almacén de la ubicación (donde se acomoda cada placa). */
export async function addRack(warehouseId: string, values: Record<string, unknown>): Promise<Result> {
  if (!(await canConfig())) return { ok: false, error: "No tienes permiso." };
  if (!z.uuid().safeParse(warehouseId).success) return { ok: false, error: "Almacén inválido." };
  const parsed = rackSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa los datos." };
  const supabase = await createClient();
  const { count } = await supabase.from("warehouse_locations").select("id", { count: "exact", head: true }).eq("warehouse_id", warehouseId);
  const { error } = await supabase.from("warehouse_locations").insert({ ...parsed.data, warehouse_id: warehouseId, position: (count ?? 0) + 1 });
  if (error) return { ok: false, error: error.code === "23505" ? "Ese código ya existe en este almacén." : friendlyDbError(error) };
  return { ok: true };
}

export async function setRackActive(id: string, active: boolean): Promise<Result> {
  if (!(await canConfig())) return { ok: false, error: "No tienes permiso." };
  if (!z.uuid().safeParse(id).success) return { ok: false, error: "Ubicación inválida." };
  const supabase = await createClient();
  const { error } = await supabase.from("warehouse_locations").update({ is_active: active }).eq("id", id);
  if (error) return { ok: false, error: friendlyDbError(error) };
  return { ok: true };
}
