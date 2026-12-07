"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { friendlyDbError, measureSchema, quantityError, receiveSchema, stockInfoSchema, stockUnitSchema } from "@/lib/erp/inventory";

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

/** Recibir una placa en tránsito: entra al almacén, guarda la medida recibida y crea el movimiento «recepción». */
export async function receiveStockUnit(id: string, values: Record<string, unknown>): Promise<ActionResult> {
  if (!(await can("erp.inventory.manage"))) return { ok: false, error: "No tienes permiso para recibir inventario." };
  if (!z.uuid().safeParse(id).success) return { ok: false, error: "Placa inválida." };
  const parsed = receiveSchema.safeParse(values);
  if (!parsed.success) {
    const fields = Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0] ?? "form"), i.message]));
    return { ok: false, error: "Revisa los campos marcados.", fields };
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_receive_stock_unit", { p_id: id, p: parsed.data });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo recibir la placa.") };
  return { ok: true };
}

/** Condición física (por inspeccionar, buena, dañada). La baja será un ajuste con motivo y aprobación. */
export async function setStockUnitCondition(id: string, condition: string): Promise<ActionResult> {
  if (!(await can("erp.inventory.manage"))) return { ok: false, error: "No tienes permiso para editar inventario." };
  if (!z.uuid().safeParse(id).success || !z.enum(["pendiente_inspeccion", "buena", "danada"]).safeParse(condition).success) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_set_stock_unit_condition", { p_id: id, p_condition: condition });
  if (error) return { ok: false, error: friendlyDbError(error) };
  return { ok: true };
}

/** Medida por etapa (packing list, recibida o actual). No cambia la existencia. */
export async function setStockUnitMeasure(id: string, stage: string, values: Record<string, unknown>): Promise<ActionResult> {
  if (!(await can("erp.inventory.manage"))) return { ok: false, error: "No tienes permiso para editar inventario." };
  if (!z.uuid().safeParse(id).success || !z.enum(["packing_list", "recibida", "actual"]).safeParse(stage).success) return { ok: false, error: "Datos inválidos." };
  const parsed = measureSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Medidas inválidas." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_set_stock_unit_measure", { p_id: id, p_stage: stage, p: parsed.data });
  if (error) return { ok: false, error: friendlyDbError(error) };
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Apartados (ADR-035): sin vencimiento. Vendedores apartan y liberan los suyos; Gerencia libera cualquiera.
// ---------------------------------------------------------------------------
const holdSchema = z.object({
  customer_name: z.string().trim().min(1, "Indica para quién es el apartado").max(200),
  project: z.string().trim().max(200).optional(),
  notes: z.string().trim().max(1000).optional(),
});

export async function holdStockUnit(id: string, values: Record<string, unknown>): Promise<ActionResult<{ id: string }>> {
  if (!(await can("erp.holds.manage"))) return { ok: false, error: "No tienes permiso para apartar placas." };
  if (!z.uuid().safeParse(id).success) return { ok: false, error: "Placa inválida." };
  const parsed = holdSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_hold_stock_unit", { p_id: id, p: parsed.data });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo apartar.") };
  return { ok: true, data: { id: data as string } };
}

/** Pasar apartados a otra vendedora (solo Gerencia; la base lo vuelve a validar). ADR-069. */
export async function transferHolds(holdIds: string[], to: string, reason?: string): Promise<ActionResult<number>> {
  const user = await getCurrentUser();
  if (!user.permissions.has("erp.holds.release_any")) return { ok: false, error: "Solo Gerencia puede pasar apartados a otra vendedora." };
  if (!holdIds.length || holdIds.length > 200 || holdIds.some((x) => !z.uuid().safeParse(x).success) || !z.uuid().safeParse(to).success) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_hold_transfer", { p_holds: holdIds, p_to: to, p_reason: reason?.trim().slice(0, 200) || null });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudieron pasar los apartados.") };
  return { ok: true, data: Number(data ?? 0) };
}

export async function releaseHold(holdId: string, reason?: string): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user.permissions.has("erp.holds.manage") && !user.permissions.has("erp.holds.release_any")) return { ok: false, error: "No tienes permiso para liberar apartados." };
  if (!z.uuid().safeParse(holdId).success) return { ok: false, error: "Apartado inválido." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_release_hold", { p_hold_id: holdId, p_reason: reason?.trim().slice(0, 500) || null });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo liberar.") };
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Ajustes (ADR-035): Almacén propone con motivo; Dirección u Operaciones aprueba. Solo al aprobar cambia la existencia.
// ---------------------------------------------------------------------------
const adjustSchema = z
  .object({
    reason_code: z.string().regex(/^[a-z0-9_]{2,30}$/, "Elige un motivo"),
    qty_delta: z.coerce.number().refine((n) => Number.isFinite(n) && n !== 0, "Indica la cantidad").optional(),
    write_off: z.boolean().optional(),
    notes: z.string().trim().max(1000).optional(),
  })
  .refine((v) => v.write_off || v.qty_delta !== undefined, { message: "Indica la cantidad a ajustar", path: ["qty_delta"] });

export async function requestAdjustment(id: string, values: Record<string, unknown>): Promise<ActionResult<{ id: string; applied: boolean }>> {
  const user = await getCurrentUser();
  const canApprove = user.permissions.has("erp.inventory.approve");
  if (!user.permissions.has("erp.inventory.adjust") && !canApprove) return { ok: false, error: "No tienes permiso para proponer ajustes." };
  if (!z.uuid().safeParse(id).success) return { ok: false, error: "Placa inválida." };
  const parsed = adjustSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_request_adjustment", { p_id: id, p: parsed.data });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo registrar el ajuste.") };
  return { ok: true, data: { id: data as string, applied: canApprove } };
}

export async function decideAdjustment(id: string, approve: boolean, notes?: string): Promise<ActionResult> {
  if (!(await can("erp.inventory.approve"))) return { ok: false, error: "No tienes permiso para aprobar ajustes." };
  if (!z.uuid().safeParse(id).success) return { ok: false, error: "Ajuste inválido." };
  if (!approve && !notes?.trim()) return { ok: false, error: "Escribe por qué se rechaza." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_decide_adjustment", { p_id: id, p_approve: approve, p_notes: notes?.trim().slice(0, 1000) || null });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo guardar la decisión.") };
  return { ok: true };
}

export async function cancelAdjustment(id: string): Promise<ActionResult> {
  if (!z.uuid().safeParse(id).success) return { ok: false, error: "Ajuste inválido." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_cancel_adjustment", { p_id: id });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo cancelar.") };
  return { ok: true };
}
