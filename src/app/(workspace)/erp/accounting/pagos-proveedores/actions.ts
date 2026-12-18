"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { friendlyDbError } from "@/lib/erp/inventory";
import type { Payables } from "./shared";

export type PayResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };
const uuid = z.uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");

const paymentSchema = z.object({
  supplier_id: z.uuid({ message: "Elige el proveedor" }),
  bank_account_id: z.uuid({ message: "Elige la cuenta bancaria" }),
  paid_on: date,
  method: z.enum(["transferencia", "cheque", "efectivo", "tarjeta", "otro"], { message: "Elige el método" }),
  reference: z.preprocess((v) => (typeof v === "string" ? v.trim() || null : null), z.string().max(80).nullable()),
  amount: z.coerce.number({ message: "Monto inválido" }).positive("Escribe el monto pagado").max(1_000_000_000),
  exchange_rate: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().positive("Tipo de cambio inválido").max(1000).nullable()),
  po_id: z.preprocess((v) => (v === "" ? null : v ?? null), z.uuid().nullable()),
  sipl_id: z.preprocess((v) => (v === "" ? null : v ?? null), z.uuid().nullable()),
  notes: z.preprocess((v) => (typeof v === "string" ? v.trim() || null : null), z.string().max(1000).nullable()),
  scheduled_id: z.preprocess((v) => (v === "" ? null : v ?? null), z.uuid().nullable()),
  applications: z.array(z.object({ doc_type: z.enum(["sipl", "gasto"]), doc_id: z.uuid(), amount: z.coerce.number().min(0).max(1_000_000_000) })).max(100),
});

/** Registra un pago a proveedor (el dinero ya salió del banco); lo no aplicado queda como anticipo ligado. */
export async function createSupplierPayment(values: unknown): Promise<PayResult<{ id: string }>> {
  const parsed = paymentSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa el pago." };
  const supabase = await createClient();
  const { scheduled_id, ...rest } = parsed.data;
  const p = { ...rest, applications: rest.applications.filter((a) => a.amount > 0) };
  // Si cubre un pago programado (ADR-120), se registra y se cierra en la misma operación.
  const { data, error } = scheduled_id
    ? await supabase.rpc("erp_supplier_payment_create_scheduled", { p, p_scheduled: scheduled_id })
    : await supabase.rpc("erp_supplier_payment_create", { p });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo registrar el pago.") };
  return { ok: true, data: { id: data as string } };
}

export async function applyAdvance(paymentId: string, docType: "sipl" | "gasto", docId: string, amount: number, on: string): Promise<PayResult> {
  if (!uuid.safeParse(paymentId).success || !uuid.safeParse(docId).success || !date.safeParse(on).success) return { ok: false, error: "Datos inválidos." };
  if (!(amount > 0)) return { ok: false, error: "Escribe el importe a aplicar." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_supplier_payment_apply", { p_payment: paymentId, p_doc_type: docType, p_doc: docId, p_amount: amount, p_date: on });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo aplicar el anticipo.") };
  return { ok: true };
}

export async function unapplyPayment(appId: string, reason: string): Promise<PayResult> {
  if (!uuid.safeParse(appId).success || !reason.trim()) return { ok: false, error: "Escribe el motivo." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_supplier_payment_unapply", { p_app: appId, p_reason: reason.trim().slice(0, 500) });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo revertir la aplicación.") };
  return { ok: true };
}

export async function cancelSupplierPayment(id: string, reason: string): Promise<PayResult> {
  if (!uuid.safeParse(id).success || !reason.trim()) return { ok: false, error: "Escribe el motivo." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_supplier_payment_cancel", { p_payment: id, p_reason: reason.trim().slice(0, 500) });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo cancelar el pago.") };
  return { ok: true };
}

/** Facturas abiertas y anticipos del proveedor en una moneda. */
export async function loadPayables(supplierId: string, currency: string): Promise<PayResult<Payables>> {
  if (!uuid.safeParse(supplierId).success || !/^[A-Z]{3}$/.test(currency)) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_supplier_payables", { p_supplier: supplierId, p_currency: currency });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudieron cargar las facturas del proveedor.") };
  return { ok: true, data: data as Payables };
}
