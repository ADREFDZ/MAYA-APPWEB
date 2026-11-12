"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { friendlyDbError, quantityError, stockInfoSchema, stockUnitSchema } from "@/lib/erp/inventory";

export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string; fields?: Record<string, string> };

async function can(permission: string) {
  const user = await getCurrentUser();
  return user.permissions.has(permission);
}

/**
 * Alta manual de una placa o lote (pruebas y carga controlada). La función de la base de datos crea la placa,
 * su primer movimiento en la bitácora y, si vienen, sus costos, todo en una sola transacción.
 */
export async function registerStockUnit(values: Record<string, unknown>): Promise<ActionResult<{ id: string }>> {
  if (!(await can("erp.inventory.manage"))) return { ok: false, error: "No tienes permiso para dar de alta inventario." };
  const parsed = stockUnitSchema.safeParse(values);
  if (!parsed.success) {
    const fields = Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0] ?? "form"), i.message]));
    return { ok: false, error: "Revisa los campos marcados.", fields };
  }
  const supabase = await createClient();
  const { data: product } = await supabase.from("products").select("unit_code, is_active").eq("id", parsed.data.product_id).maybeSingle();
  if (!product?.is_active) return { ok: false, error: "El producto no existe o está inactivo.", fields: { product_id: "Elige un producto activo" } };
  const qtyError = quantityError(product.unit_code as string, parsed.data);
  if (qtyError) return { ok: false, error: qtyError, fields: product.unit_code === "M2" ? { length_cm: qtyError } : { qty: qtyError } };

  const hasCosts = parsed.data.fob_cost !== undefined || parsed.data.landed_cost !== undefined;
  if (hasCosts && !(await can("finance.costs.read"))) return { ok: false, error: "No tienes permiso para capturar costos." };

  const { data, error } = await supabase.rpc("erp_register_stock_unit", { p: parsed.data });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo dar de alta.") };
  return { ok: true, data: { id: data as string } };
}

export async function relocateStockUnit(id: string, locationId: string | null, notes?: string): Promise<ActionResult> {
  if (!(await can("erp.inventory.manage"))) return { ok: false, error: "No tienes permiso para mover inventario." };
  if (!z.uuid().safeParse(id).success || (locationId && !z.uuid().safeParse(locationId).success)) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_relocate_stock_unit", { p_id: id, p_location_id: locationId, p_notes: notes?.slice(0, 1000) ?? null });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo cambiar la ubicación.") };
  return { ok: true };
}

/** Bloque, bundle, código, proveedor, fecha y notas: no cambian el saldo. Solo se envía lo que cambió. */
export async function updateStockUnitInfo(id: string, values: Record<string, unknown>): Promise<ActionResult> {
  if (!(await can("erp.inventory.manage"))) return { ok: false, error: "No tienes permiso para editar inventario." };
  if (!z.uuid().safeParse(id).success) return { ok: false, error: "Placa inválida." };
  const parsed = stockInfoSchema.partial().safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  // Las llaves enviadas se respetan aunque vengan vacías (vacío = borrar el dato).
  const payload = Object.fromEntries(Object.keys(values).filter((k) => k in stockInfoSchema.shape).map((k) => [k, (parsed.data as Record<string, unknown>)[k] ?? ""]));
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_update_stock_unit_info", { p_id: id, p: payload });
  if (error) return { ok: false, error: friendlyDbError(error) };
  return { ok: true };
}
