"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { friendlyDbError } from "@/lib/erp/inventory";

/** Factura de cada entrega (plan de Marco). Registra y cancela Cobranza; las reglas viven en la base de datos. */
export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

const uuid = z.uuid();
const cfdi = z.string().trim().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/, "UUID no válido.");
const schema = z.object({
  cfdi_uuid: cfdi,
  cfdi_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida"),
  payment_method: z.enum(["PPD", "PUE"]),
  advance_applied: z.coerce.number().min(0).max(1_000_000_000),
  credit_note_uuid: cfdi.nullable(),
  exchange_rate: z.coerce.number().positive().max(1000).nullable(),
});

export async function registerInvoice(deliveryId: string, values: unknown): Promise<ActionResult<{ id: string }>> {
  const user = await getCurrentUser();
  if (!user.permissions.has("finance.receivables.manage")) return { ok: false, error: "Las facturas las registra Cobranza." };
  if (!uuid.safeParse(deliveryId).success) return { ok: false, error: "Datos inválidos." };
  const parsed = schema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa la factura." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_invoice_register", { p_delivery: deliveryId, p: parsed.data });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo registrar la factura.") };
  return { ok: true, data: { id: data as string } };
}

export async function cancelInvoice(invoiceId: string, reason: string): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user.permissions.has("finance.receivables.manage")) return { ok: false, error: "Las facturas las cancela Cobranza." };
  if (!uuid.safeParse(invoiceId).success) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_invoice_cancel", { p_invoice: invoiceId, p_reason: String(reason ?? "").trim().slice(0, 500) });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo cancelar la factura.") };
  return { ok: true };
}
