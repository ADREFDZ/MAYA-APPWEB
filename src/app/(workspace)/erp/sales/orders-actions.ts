"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { friendlyDbError } from "@/lib/erp/inventory";
import { ORDER_SELECT, type OrderRow } from "./orders-shared";

/** Pedidos de venta (Sale Order de SPS, ADR-042). Todo pasa por funciones de la base de datos con sus permisos. */
export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

const uuid = z.uuid();
const bad = { ok: false as const, error: "Datos inválidos." };

/** Aceptar la cotización → pedido «Por confirmar» con las placas elegidas asignadas. Idempotente. */
export async function acceptQuote(quoteId: string): Promise<ActionResult<{ id: string }>> {
  const user = await getCurrentUser();
  if (!user.permissions.has("erp.orders.manage")) return { ok: false, error: "No tienes permiso para crear pedidos." };
  if (!uuid.safeParse(quoteId).success) return bad;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_quote_accept", { p_quote: quoteId });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo crear el pedido.") };
  return { ok: true, data: { id: data as string } };
}

export async function listDealOrders(dealId: string): Promise<OrderRow[]> {
  if (!uuid.safeParse(dealId).success) return [];
  const supabase = await createClient();
  const { data } = await supabase.from("sales_orders").select(ORDER_SELECT).eq("deal_id", dealId).order("created_at", { ascending: false });
  return (data ?? []) as unknown as OrderRow[];
}

const headSchema = z
  .object({
    fulfillment_type: z.enum(["entrega", "recoge", "dropship"]),
    warehouse_id: z.uuid().nullable(),
    contact_id: z.uuid().nullable(),
    payment_terms_code: z.string().max(30).nullable(),
    project_name: z.string().trim().max(200).nullable(),
    customer_po: z.string().trim().max(80).nullable(),
    ship_to: z.string().trim().max(500).nullable(),
    requested_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    notes: z.string().max(2000).nullable(),
    secondary_owner_id: z.uuid().nullable(),
    end_use_segment: z.enum(["arquitecto", "interiorista", "constructor", "desarrollador", "particular", "distribuidor", "otro"]).nullable(),
    project_type: z.enum(["stock", "origen"]),
    exchange_rate: z.coerce.number().positive("El tipo de cambio debe ser mayor a 0").max(1000).nullable(),
  })
  .partial();

/** Guarda solo los campos que cambiaron (regla de tiempo real: no se reescribe lo que otra persona editó). */
export async function updateOrder(id: string, values: unknown): Promise<ActionResult> {
  if (!uuid.safeParse(id).success) return bad;
  const parsed = headSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa los datos." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_order_update", { p_order: id, p: parsed.data });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo guardar el pedido.") };
  return { ok: true };
}

const lineSchema = z
  .object({
    qty: z.coerce.number().positive("La cantidad debe ser mayor a 0").max(1_000_000),
    unit_price: z.coerce.number().min(0, "El precio no puede ser negativo").max(100_000_000),
    discount_pct: z.coerce.number().min(0).max(100, "El descuento va de 0 a 100%"),
    notes: z.string().trim().max(500).nullable(),
  })
  .partial();

/** Update Item de SPS: cantidad, precio o descuento. No toca el inventario. */
export async function updateOrderLine(lineId: string, values: unknown): Promise<ActionResult> {
  if (!uuid.safeParse(lineId).success) return bad;
  const parsed = lineSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa la línea." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_order_line_update", { p_line: lineId, p: parsed.data });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo actualizar la línea.") };
  return { ok: true };
}

export async function allocateUnits(lineId: string, unitIds: string[]): Promise<ActionResult> {
  if (!uuid.safeParse(lineId).success || !unitIds.length || unitIds.length > 200 || unitIds.some((u) => !uuid.safeParse(u).success)) return bad;
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_order_allocate", { p_line: lineId, p_units: unitIds });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudieron asignar las placas.") };
  return { ok: true };
}

export async function deallocateUnits(allocationIds: string[], reason?: string): Promise<ActionResult> {
  if (!allocationIds.length || allocationIds.length > 200 || allocationIds.some((u) => !uuid.safeParse(u).success)) return bad;
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_order_deallocate", { p_allocations: allocationIds, p_reason: reason?.trim().slice(0, 500) || null });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudieron liberar las placas.") };
  return { ok: true };
}

/** Alargar la fecha límite de las placas de un pedido por confirmar (vendedor dueño o Gerencia; ADR-066). */
export async function extendOrderHold(orderId: string, until: string): Promise<ActionResult> {
  if (!uuid.safeParse(orderId).success || !/^\d{4}-\d{2}-\d{2}$/.test(until)) return bad;
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_order_extend_hold", { p_order: orderId, p_until: until });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo cambiar la fecha.") };
  return { ok: true };
}

const paymentSchema = z.object({
  received_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida"),
  amount: z.coerce.number().positive("Captura el importe").max(1_000_000_000),
  method: z.enum(["transferencia", "cheque", "efectivo", "tarjeta", "otro"]),
  reference: z.string().trim().max(120).nullable(),
  bank_account_id: z.uuid("Elige la cuenta bancaria donde se depositó."),
  // Con factura es el cobro del saldo de esa entrega; sin factura, anticipo.
  invoice_id: z.uuid().nullable().optional(),
  exchange_rate: z.coerce.number().positive().max(1000).nullable(),
  notes: z.string().trim().max(1000).nullable(),
  // Llave de la operación: la misma al reintentar o con doble clic, así la base no registra dos anticipos.
  request_key: z.uuid(),
});

export async function addPayment(orderId: string, values: unknown): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user.permissions.has("finance.receivables.manage")) return { ok: false, error: "Los anticipos los registra Cobranza." };
  if (!uuid.safeParse(orderId).success) return bad;
  const parsed = paymentSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa el anticipo." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_order_add_payment", { p_order: orderId, p: parsed.data });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo registrar el anticipo.") };
  return { ok: true };
}

export async function voidPayment(paymentId: string, reason: string, date: string | null): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user.permissions.has("finance.receivables.manage")) return { ok: false, error: "Los anticipos los anula Cobranza." };
  if (!uuid.safeParse(paymentId).success || (date && !/^\d{4}-\d{2}-\d{2}$/.test(date))) return bad;
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_order_void_payment", { p_payment: paymentId, p_reason: reason.trim().slice(0, 500), p_date: date });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo anular el anticipo.") };
  return { ok: true };
}

export async function cancelOrder(orderId: string, reason: string): Promise<ActionResult> {
  if (!uuid.safeParse(orderId).success) return bad;
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_order_cancel", { p_order: orderId, p_reason: reason.trim().slice(0, 500) });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo cancelar el pedido.") };
  return { ok: true };
}

/** Nota interna (bitácora con quién y cuándo, como «Add More Internal Notes» de SPS). */
export async function addOrderNote(orderId: string, body: string): Promise<ActionResult> {
  if (!uuid.safeParse(orderId).success || !body.trim() || body.length > 1000) return bad;
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_order_add_note", { p_order: orderId, p_body: body.trim() });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo guardar la nota.") };
  return { ok: true };
}
