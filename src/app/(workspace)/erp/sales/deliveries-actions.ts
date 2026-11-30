"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { friendlyDbError } from "@/lib/erp/inventory";

/** Hoja de surtido, remisión y cierre de pedido (ADR-045). Las reglas viven en la base de datos. */
export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

const uuid = z.uuid();
const bad = { ok: false as const, error: "Datos inválidos." };

const createSchema = z.object({
  stock_unit_ids: z.array(z.uuid()).max(300),
  lines: z.array(z.object({ order_line_id: z.uuid(), qty: z.coerce.number().positive("Cantidad inválida").max(1_000_000) })).max(200),
  requested_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  notes: z.string().trim().max(1000).nullable(),
});

/** Pedir surtir: crea la hoja de surtido con las placas asignadas elegidas y las cantidades de las otras líneas. */
export async function createDelivery(orderId: string, values: unknown): Promise<ActionResult<{ id: string }>> {
  if (!uuid.safeParse(orderId).success) return bad;
  const parsed = createSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa la hoja de surtido." };
  if (!parsed.data.stock_unit_ids.length && !parsed.data.lines.length) return { ok: false, error: "Elige al menos una placa o una línea." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_delivery_create", { p_order: orderId, p: parsed.data });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo crear la hoja de surtido.") };
  return { ok: true, data: { id: data as string } };
}

export async function prepareDelivery(id: string): Promise<ActionResult> {
  if (!uuid.safeParse(id).success) return bad;
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_delivery_prepare", { p_delivery: id });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo marcar como surtida.") };
  return { ok: true };
}

export async function authorizeDelivery(id: string, note: string): Promise<ActionResult> {
  if (!uuid.safeParse(id).success || !note.trim()) return { ok: false, error: "Escribe por qué se autoriza." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_delivery_authorize", { p_delivery: id, p_note: note.trim().slice(0, 500) });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo autorizar la salida.") };
  return { ok: true };
}

const confirmSchema = z.object({
  delivered_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida"),
  received_by_name: z.string().trim().min(1, "Escribe quién recibe").max(200),
  vehicle: z.string().trim().max(120).nullable(),
  driver: z.string().trim().max(120).nullable(),
  delivery_notes: z.string().trim().max(1000).nullable(),
});

/** Remisión: confirma que el material salió. Descuenta el inventario de cada placa. */
export async function confirmDelivery(id: string, values: unknown): Promise<ActionResult> {
  if (!uuid.safeParse(id).success) return bad;
  const parsed = confirmSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa la remisión." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_delivery_confirm", { p_delivery: id, p: parsed.data });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo confirmar la salida.") };
  return { ok: true };
}

export async function cancelDelivery(id: string, reason: string): Promise<ActionResult> {
  if (!uuid.safeParse(id).success || !reason.trim()) return { ok: false, error: "Escribe por qué se cancela." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_delivery_cancel", { p_delivery: id, p_reason: reason.trim().slice(0, 500) });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo cancelar la hoja de surtido.") };
  return { ok: true };
}

/** Close this Sale Order de SPS. */
export async function closeOrder(orderId: string, reason: string): Promise<ActionResult> {
  if (!uuid.safeParse(orderId).success) return bad;
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_order_close", { p_order: orderId, p_reason: reason.trim().slice(0, 500) || null });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo cerrar el pedido.") };
  return { ok: true };
}

const returnSchema = z.object({
  reason: z.enum(["cliente_no_acepto", "danada_en_entrega", "error_de_surtido", "sobrante", "otro"]),
  notes: z.string().trim().max(1000).nullable(),
  received_by_name: z.string().trim().max(200).nullable(),
  returned_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  lines: z.array(z.object({ delivery_line_id: z.uuid(), condition_status: z.enum(["buena", "danada", "pendiente_inspeccion"]) })).min(1, "Elige qué se devuelve.").max(300),
});

/** Devolución física: las placas regresan a existencia con su motivo y condición (ADR-049). */
export async function createReturn(deliveryId: string, values: unknown): Promise<ActionResult<{ id: string }>> {
  if (!uuid.safeParse(deliveryId).success) return bad;
  const parsed = returnSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_return_create", { p_delivery: deliveryId, p: parsed.data });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo registrar la devolución.") };
  return { ok: true, data: { id: data as string } };
}
