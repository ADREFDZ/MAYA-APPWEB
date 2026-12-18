"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { friendlyDbError } from "@/lib/erp/inventory";
import { SCHEDULED_SELECT, type ScheduledPayment } from "@/lib/erp/scheduled-payments";

/** Pagos programados (ADR-120). Permisos y reglas en la base (erp_scheduled_payment*). */

type Result<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };
const uuid = z.uuid();
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const itemSchema = z.object({
  concept: z.string().trim().min(1, "Escribe el concepto de cada pago.").max(120),
  amount: z.coerce.number({ message: "Monto inválido" }).positive("Escribe el monto de cada pago.").max(1_000_000_000),
  pct: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().positive().max(100).nullable()),
  due_date: z.string().regex(DATE, "Elige la fecha de cada pago."),
  payer_id: z.uuid("Elige quién paga."),
});
const createSchema = z.object({ doc_type: z.enum(["oc", "sipl"]), doc_id: z.uuid(), items: z.array(itemSchema).min(1, "Agrega al menos un pago.").max(12) });

export async function createScheduledPayments(values: z.input<typeof createSchema>): Promise<Result<{ n: number }>> {
  const p = createSchema.safeParse(values);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Revisa los pagos." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_scheduled_payments_create", { p: p.data });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudieron programar los pagos.") };
  return { ok: true, data: { n: Number(data) } };
}

const updateSchema = z.object({
  concept: z.string().trim().min(1, "Escribe el concepto.").max(120),
  amount: z.coerce.number({ message: "Monto inválido" }).positive("Escribe el monto.").max(1_000_000_000),
  due_date: z.string().regex(DATE, "Elige la fecha."),
  payer_id: z.uuid("Elige quién paga."),
});

export async function updateScheduledPayment(id: string, values: z.input<typeof updateSchema>): Promise<Result> {
  const p = updateSchema.safeParse(values);
  if (!uuid.safeParse(id).success || !p.success) return { ok: false, error: p.success ? "Pago inválido." : (p.error.issues[0]?.message ?? "Revisa el pago.") };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_scheduled_payment_update", { p_id: id, p: { ...p.data, pct: null } });
  return error ? { ok: false, error: friendlyDbError(error, "No se pudo guardar el cambio.") } : { ok: true };
}

export async function cancelScheduledPayment(id: string, reason: string): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Pago inválido." };
  if (!reason.trim()) return { ok: false, error: "Escribe el motivo." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_scheduled_payment_cancel", { p_id: id, p_reason: reason.trim().slice(0, 500) });
  return error ? { ok: false, error: friendlyDbError(error, "No se pudo cancelar.") } : { ok: true };
}

/** Pagos programados de un documento (para refrescar la tarjeta en tiempo real). */
export async function listDocScheduled(docType: "oc" | "sipl", docId: string): Promise<ScheduledPayment[]> {
  if (!uuid.safeParse(docId).success) return [];
  const supabase = await createClient();
  const { data } = await supabase.from("scheduled_payments").select(SCHEDULED_SELECT)
    .eq(docType === "oc" ? "po_id" : "sipl_id", docId).order("due_date");
  return (data ?? []) as unknown as ScheduledPayment[];
}

/** Quién puede pagar (Cuentas por pagar). */
export async function listPayers(): Promise<{ id: string; name: string }[]> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("erp_payers");
  return (data ?? []) as { id: string; name: string }[];
}
