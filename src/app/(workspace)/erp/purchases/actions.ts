"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { friendlyDbError } from "@/lib/erp/inventory";
import type { CloseReview } from "./shared";

/** Compras (ADR-046): proveedores, OC y SIPL. Las reglas y permisos viven en la base de datos (funciones erp_*). */
export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

const uuid = z.uuid();
const bad = { ok: false as const, error: "Datos inválidos." };
const date = z.preprocess((v) => (v === "" ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida").nullable());
const opt = (max: number) => z.preprocess((v) => (typeof v === "string" ? v.trim() || null : v ?? null), z.string().max(max).nullable());
const optUuid = z.preprocess((v) => (v === "" ? null : v ?? null), z.uuid().nullable());
const num = (min: number, msg: string) => z.coerce.number({ message: msg }).min(min, msg).max(1_000_000_000);

// ---------------------------------------------------------------- proveedores
const supplierSchema = z.object({
  legal_name: z.string().trim().min(2, "Escribe el nombre del proveedor").max(200),
  trade_name: opt(200),
  kind: z.enum(["empresa", "persona"]),
  rfc: opt(20),
  country: z.string().trim().regex(/^[A-Za-z]{2}$/, "País: clave de 2 letras (MX, IT, BR…)"),
  preferred_currency: z.enum(["MXN", "USD", "EUR"]),
  email: z.preprocess((v) => (v === "" ? null : v), z.string().trim().toLowerCase().email("Correo inválido").nullable()),
  phone_e164: z.preprocess((v) => (v === "" ? null : v), z.string().trim().regex(/^\+[1-9][0-9]{7,14}$/, "Teléfono en formato internacional: +39…").nullable()),
  website: opt(200),
  supplier_kind: z.enum(["mercancia", "servicios"], { message: "Elige el tipo de proveedor" }),
  supplier_terms_text: opt(200),
  supplier_terms_code: opt(40),
  lead_time_days: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().int().min(0).max(730).nullable()),
  notes: z.string().trim().max(4000),
  is_active: z.boolean(),
});

/** Condiciones de pago del catálogo que aplican a proveedores (para el alta y edición del proveedor). */
export async function listSupplierTerms(): Promise<{ code: string; name: string; days: number | null; advance_pct: number | null }[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("payment_terms").select("code, name, days, advance_pct").eq("is_active", true).in("applies_to", ["proveedores", "ambos"]).order("position");
  return ((data ?? []) as { code: string; name: string; days: number | null; advance_pct: number | null }[]).map((t) => ({ ...t, advance_pct: t.advance_pct === null ? null : Number(t.advance_pct) }));
}

export async function saveSupplier(id: string | null, values: unknown): Promise<ActionResult<{ id: string }>> {
  if (id && !uuid.safeParse(id).success) return bad;
  const parsed = supplierSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa los datos del proveedor." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_supplier_save", { p_id: id, p: parsed.data });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo guardar el proveedor.") };
  return { ok: true, data: { id: data as string } };
}

// ---------------------------------------------------------------- órdenes de compra
const poLineSchema = z.object({
  line_kind: z.enum(["producto", "cargo"]),
  product_id: optUuid,
  description: z.string().trim().min(1, "Cada renglón necesita descripción").max(300),
  unit_code: z.string().min(1).max(10),
  qty: num(0.0001, "Cantidad inválida"),
  unit_cost: num(0, "Costo inválido"),
  eta: date,
  notes: opt(500),
  requisition_id: optUuid.optional(),
});
const poSchema = z.object({
  supplier_id: z.uuid({ message: "Elige el proveedor" }),
  currency_code: z.enum(["MXN", "USD", "EUR"]),
  exchange_rate: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().positive("Tipo de cambio inválido").max(1000).nullable()),
  tax_code: z.string().min(1).max(20),
  payment_terms_text: opt(200),
  purchase_warehouse_id: optUuid,
  ship_to_warehouse_id: optUuid,
  sales_order_id: optUuid,
  supplier_so: opt(80),
  requested_ship_date: date,
  notes: opt(2000),
  internal_notes: opt(2000),
  lines: z.array(poLineSchema).min(1, "Agrega al menos un renglón").max(200),
});

export async function savePo(id: string | null, values: unknown): Promise<ActionResult<{ id: string }>> {
  if (id && !uuid.safeParse(id).success) return bad;
  const parsed = poSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa la orden de compra." };
  if (parsed.data.currency_code !== "MXN" && !parsed.data.exchange_rate) return { ok: false, error: "Escribe el tipo de cambio de la OC." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_po_save", { p_po: id, p: parsed.data });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo guardar la orden de compra.") };
  return { ok: true, data: { id: data as string } };
}

/** Emitir: según el total en pesos queda emitida o «por autorizar» (rangos de Configuración → Compras). */
export async function issuePo(id: string): Promise<ActionResult<{ status: "emitida" | "por_autorizar" }>> {
  if (!uuid.safeParse(id).success) return bad;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_po_issue", { p_po: id });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo emitir la OC.") };
  return { ok: true, data: { status: data === "por_autorizar" ? "por_autorizar" : "emitida" } };
}

export async function approvePo(id: string, comment: string): Promise<ActionResult> {
  if (!uuid.safeParse(id).success) return bad;
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_po_approve", { p_po: id, p_comment: comment.trim().slice(0, 500) || null });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo autorizar la OC.") };
  return { ok: true };
}

export async function rejectPo(id: string, reason: string): Promise<ActionResult> {
  if (!uuid.safeParse(id).success || !reason.trim()) return { ok: false, error: "Escribe por qué se rechaza." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_po_reject", { p_po: id, p_reason: reason.trim().slice(0, 500) });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo rechazar la OC.") };
  return { ok: true };
}

export async function withdrawPo(id: string): Promise<ActionResult> {
  if (!uuid.safeParse(id).success) return bad;
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_po_withdraw", { p_po: id });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo regresar a borrador.") };
  return { ok: true };
}

// ---------------------------------------------------------------- requisiciones
const reqSchema = z.object({
  product_id: z.uuid({ message: "Elige el producto" }),
  qty: num(0.0001, "Escribe la cantidad"),
  supplier_id: optUuid,
  needed_by: date,
  notes: opt(1000),
});

/** Requisición de reposición (Gerencia de ventas o Compras). Las de pedidos se crean solas al confirmar. */
export async function createRequisition(values: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = reqSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa la requisición." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_req_create", { p: parsed.data });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo crear la requisición.") };
  return { ok: true, data: { id: data as string } };
}

export async function cancelRequisition(id: string, reason: string): Promise<ActionResult> {
  if (!uuid.safeParse(id).success || !reason.trim()) return { ok: false, error: "Escribe el motivo." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_req_cancel", { p_req: id, p_reason: reason.trim().slice(0, 500) });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo cancelar la requisición.") };
  return { ok: true };
}

// ---------------------------------------------------------------- rangos de autorización
const rulesSchema = z
  .array(z.object({ min_mxn: z.coerce.number({ message: "Monto inválido" }).min(0, "Monto inválido").max(1_000_000_000_000), approver_role: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/).nullable() }))
  .max(10, "Máximo 10 rangos");

export async function saveApprovalRules(values: unknown): Promise<ActionResult> {
  const parsed = rulesSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa los rangos." };
  if (new Set(parsed.data.map((r) => r.min_mxn)).size !== parsed.data.length) return { ok: false, error: "Dos rangos empiezan en el mismo monto." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_po_approval_rules_save", { p: parsed.data });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudieron guardar los rangos.") };
  return { ok: true };
}

/** Lo que conviene revisar antes de cerrar la OC (la base lo calcula; importes solo para quien ve costos). */
export async function getCloseReview(id: string): Promise<ActionResult<CloseReview>> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_po_close_review", { p_po: id });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo revisar la OC.") };
  return { ok: true, data: data as CloseReview };
}

/** Cerrar (motivo solo si hay pendientes; la base lo revisa) o cancelar (siempre con motivo). */
export async function closePo(id: string, cancel: boolean, reason: string): Promise<ActionResult> {
  if (!uuid.safeParse(id).success || (cancel && !reason.trim())) return { ok: false, error: "Escribe el motivo." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_po_close", { p_po: id, p_cancel: cancel, p_reason: reason.trim().slice(0, 500) });
  if (error) return { ok: false, error: friendlyDbError(error, cancel ? "No se pudo cancelar la OC." : "No se pudo cerrar la OC.") };
  return { ok: true };
}

// ---------------------------------------------------------------- SIPL
const shipment = {
  invoice_number: opt(80),
  invoice_date: date,
  bl_date: date,
  due_date: date,
  eta: date,
  shipment_method: z.preprocess((v) => (v === "" ? null : v ?? null), z.enum(["maritimo", "terrestre", "aereo", "ferroviario"]).nullable()),
  shipment_terms: z.preprocess((v) => (v === "" ? null : v ?? null), z.enum(["FOB", "CIF", "CFR", "EXW", "FCA", "DAP", "DDP", "otro"]).nullable()),
  container_number: opt(40),
  freight_forwarder: opt(120),
  transit_status: z.enum(["no_enviado", "listo", "en_el_mar", "en_puerto", "retenido_aduana", "en_tren", "en_camino"]),
  exchange_rate: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().positive("Tipo de cambio inválido").max(1000).nullable()),
  notes: opt(2000),
};
const siplCreateSchema = z.object({
  ...shipment,
  lines: z
    .array(
      z.object({
        po_line_id: optUuid,
        description: opt(300),
        unit_code: opt(10),
        billed_qty: num(0, "Cantidad facturada inválida"),
        unit_cost: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().min(0, "Costo inválido").max(1_000_000_000).nullable()),
      }),
    )
    .min(1, "Agrega al menos un renglón")
    .max(200),
});

/** Add Supplier Invoice/Packing List desde la OC. */
export async function createSipl(poId: string, values: unknown): Promise<ActionResult<{ id: string }>> {
  if (!uuid.safeParse(poId).success) return bad;
  const parsed = siplCreateSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa la SIPL." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_sipl_create", { p_po: poId, p: parsed.data });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo crear la SIPL.") };
  return { ok: true, data: { id: data as string } };
}

const posNum = (max: number, msg: string) => z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().positive(msg).max(max).nullable());
const siplUpdateSchema = z
  .object({
    ...shipment,
    container_number: opt(200),
    internal_notes: opt(2000),
    bl_number: opt(60),
    vessel: opt(120),
    voyage: opt(40),
    port_loading: opt(80),
    port_discharge: opt(80),
    arrived_on: date,
    customs_cleared_on: date,
    pedimento_number: opt(40),
    pedimento_exchange_rate: posNum(999, "Tipo de cambio del pedimento inválido"),
    gross_weight_kg: posNum(9_999_999, "Peso inválido"),
  })
  .partial();

/** Datos del embarque (estado del viaje, ETA, contenedor…). Solo se mandan los campos que cambiaron. */
export async function updateSipl(id: string, values: unknown): Promise<ActionResult> {
  if (!uuid.safeParse(id).success) return bad;
  const parsed = siplUpdateSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa los datos del embarque." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_sipl_update", { p_sipl: id, p: parsed.data });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo guardar el embarque.") };
  return { ok: true };
}

const slabSchema = z.object({
  block: opt(60),
  bundle: opt(60),
  supplier_ref: opt(60),
  supplier_barcode: opt(80),
  length_cm: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().positive("Largo inválido").max(2000).nullable()),
  width_cm: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().positive("Ancho inválido").max(2000).nullable()),
  thickness_mm: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().positive("Espesor inválido").max(500).nullable()),
  qty: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().positive("Cantidad inválida").max(1_000_000).nullable()),
});

/** Captura del packing list: placas en tránsito de un renglón (serie SIPL-n y código MSI los pone la base). */
export async function addSlabs(lineId: string, slabs: unknown): Promise<ActionResult<{ count: number }>> {
  if (!uuid.safeParse(lineId).success) return bad;
  const parsed = z.array(slabSchema).min(1, "Agrega al menos una placa").max(500).safeParse(slabs);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa el packing list." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_sipl_add_slabs", { p_line: lineId, p_slabs: parsed.data });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo guardar el packing list.") };
  return { ok: true, data: { count: Number(data ?? 0) } };
}

export async function removeSlab(unitId: string): Promise<ActionResult> {
  if (!uuid.safeParse(unitId).success) return bad;
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_sipl_remove_slab", { p_unit: unitId });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo quitar la placa.") };
  return { ok: true };
}

export async function cancelSipl(id: string, reason: string): Promise<ActionResult> {
  if (!uuid.safeParse(id).success || !reason.trim()) return { ok: false, error: "Escribe el motivo." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_sipl_cancel", { p_sipl: id, p_reason: reason.trim().slice(0, 500) });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo cancelar la SIPL.") };
  return { ok: true };
}

// ---------------------------------------------------------------- facturas de gasto (Freight Bills de SPS)
const billSchema = z.object({
  bill_kind: z.enum(["flete", "gasto"]),
  vendor_id: z.uuid({ message: "Elige el proveedor" }),
  warehouse_id: optUuid,
  invoice_number: opt(60),
  invoice_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Captura la fecha de la factura"),
  due_date: date,
  payment_terms_code: z.string().min(1, "Elige las condiciones de pago").max(40),
  tax_code: opt(20),
  currency_code: z.enum(["MXN", "USD", "EUR"]),
  exchange_rate: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().positive("Tipo de cambio inválido").max(1000).nullable()),
  sipl_id: optUuid,
  sales_order_id: optUuid,
  alloc_by_tariff: z.coerce.number().min(0, "La parte por arancel no puede ser negativa").max(1_000_000_000),
  hold_payment: z.boolean(),
  hold_reason: opt(500),
  printed_notes: opt(2000),
  internal_notes: opt(2000),
  lines: z
    .array(z.object({
      account_name: opt(120),
      service: opt(120),
      description: opt(500),
      qty: num(0.0001, "Cantidad inválida"),
      unit_code: opt(10),
      unit_price: z.coerce.number({ message: "Precio inválido" }).min(-1_000_000_000).max(1_000_000_000),
      taxable: z.boolean(),
      expense_type_code: z.preprocess((v) => (v === "" ? null : v ?? null), z.string().regex(/^[a-z][a-z0-9_]{1,40}$/).nullable()),
    }))
    .min(1, "Agrega al menos un renglón")
    .max(60),
});

export async function saveBill(id: string | null, values: unknown): Promise<ActionResult<{ id: string }>> {
  if (id && !uuid.safeParse(id).success) return bad;
  const parsed = billSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa la factura." };
  if (parsed.data.currency_code !== "MXN" && !parsed.data.exchange_rate) return { ok: false, error: "Captura el tipo de cambio." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_bill_save", { p_id: id, p: parsed.data });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo guardar la factura.") };
  return { ok: true, data: { id: data as string } };
}

export async function cancelBill(id: string, reason: string): Promise<ActionResult> {
  if (!uuid.safeParse(id).success || !reason.trim()) return { ok: false, error: "Escribe el motivo." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_bill_cancel", { p_id: id, p_reason: reason.trim().slice(0, 500) });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo cancelar.") };
  return { ok: true };
}

// ---------------------------------------------------------------- recepción guiada (I-3, ADR-072)
const measure = (max: number) => z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().positive().max(max).nullable());
const checkSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(2000),
  result: z.enum(["bien", "danada", "falta"]).nullable(),
  length_cm: measure(2000).optional(),
  width_cm: measure(2000).optional(),
  qty: measure(1_000_000).optional(),
  notes: opt(500).optional(),
});

/** Marca una o varias placas de la SIPL (llegó bien, dañada, no llegó) o quita la marca (`result` null). */
export async function checkSlabs(siplId: string, ids: string[], result: string | null, extra: Record<string, unknown> = {}): Promise<ActionResult> {
  if (!uuid.safeParse(siplId).success) return bad;
  const parsed = checkSchema.safeParse({ ids, result, ...extra });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa la medida." };
  const { ids: list, result: r, ...p } = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_sipl_check", { p_sipl: siplId, p_units: list, p_result: r, p });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo guardar la revisión.") };
  return { ok: true };
}

const finishSchema = z.object({
  warehouse_id: z.uuid({ message: "Elige el almacén" }),
  received_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida"),
});

/** Termina la recepción guiada: entran las placas revisadas; las faltantes se quedan y se avisa a Compras. */
export async function finishReceipt(siplId: string, values: unknown): Promise<ActionResult<{ received: number; ok: number; damaged: number; missing: number }>> {
  if (!uuid.safeParse(siplId).success) return bad;
  const parsed = finishSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa la recepción." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_sipl_receive_checked", { p_sipl: siplId, p: parsed.data });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo terminar la recepción.") };
  return { ok: true, data: data as { received: number; ok: number; damaged: number; missing: number } };
}

// ---------------------------------------------------------------- tipos de gasto de importación
const typesSchema = z
  .array(z.object({
    code: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/).nullable(),
    name: z.string().trim().min(2, "Cada tipo necesita nombre").max(80),
    at_cost: z.boolean(),
    allocation: z.enum(["m2", "valor", "igi"]).nullable(),
    is_active: z.boolean(),
  }))
  .max(40);

// ---------------------------------------------------------------- fracciones arancelarias (ADR-116)
const fractionsSchema = z
  .array(z.object({
    code: z.string().trim().regex(/^[0-9]{4}\.[0-9]{2}\.[0-9]{2}(\.[0-9]{2})?$/, "Escribe la fracción como 6802.91.01"),
    description: z.string().trim().min(2, "Cada fracción necesita descripción").max(160),
    igi_rate: z.number().min(0, "La tasa de IGI no puede ser negativa").max(1, "La tasa de IGI va de 0% a 100%"),
    is_active: z.boolean(),
  }))
  .max(200)
  .refine((rows) => new Set(rows.map((r) => r.code)).size === rows.length, "Hay una fracción repetida.");

export async function saveTariffFractions(values: unknown): Promise<ActionResult> {
  const parsed = fractionsSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa las fracciones." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_tariff_fractions_save", { p: parsed.data });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudieron guardar las fracciones.") };
  return { ok: true };
}

/** Fracción y tasa de IGI de un renglón de la SIPL (tasa null = la de la fracción). */
export async function setSiplLineTariff(lineId: string, code: string | null, rate: number | null): Promise<ActionResult> {
  if (!uuid.safeParse(lineId).success) return bad;
  if (rate != null && !(rate >= 0 && rate <= 1)) return { ok: false, error: "La tasa de IGI va de 0% a 100%." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_sipl_line_tariff", { p_line: lineId, p_code: code ?? "", p_rate: rate });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo cambiar la fracción.") };
  return { ok: true };
}

export async function saveExpenseTypes(values: unknown): Promise<ActionResult> {
  const parsed = typesSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa los tipos." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_expense_types_save", { p: parsed.data });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudieron guardar los tipos de gasto.") };
  return { ok: true };
}
