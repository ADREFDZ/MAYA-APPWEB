"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { friendlyDbError } from "@/lib/erp/inventory";
import { normalizeReceipt, type OpenDocs, type Receipt } from "@/lib/erp/receipts";

export type ReceiptResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };
const uuid = z.uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");
const money = z.coerce.number({ message: "Importe inválido" }).min(0).max(1_000_000_000);

const receiptSchema = z.object({
  request_key: z.uuid(),
  account_id: z.uuid({ message: "Elige el cliente" }),
  bank_account_id: z.uuid({ message: "Elige la cuenta donde entró" }),
  received_on: date,
  method: z.enum(["transferencia", "cheque", "efectivo", "tarjeta", "otro"], { message: "Elige el método" }),
  reference: z.preprocess((v) => (typeof v === "string" ? v.trim() || null : null), z.string().max(120).nullable()),
  amount: z.coerce.number({ message: "Monto inválido" }).positive("Escribe el monto recibido").max(1_000_000_000),
  exchange_rate: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().positive("Tipo de cambio inválido").max(1000).nullable()),
  notes: z.preprocess((v) => (typeof v === "string" ? v.trim() || null : null), z.string().max(1000).nullable()),
  applications: z
    .array(z.object({ invoice_id: z.uuid().nullable(), order_id: z.uuid().nullable(), amount: money }).refine((a) => !!a.invoice_id !== !!a.order_id, "Documento inválido"))
    .max(200),
  roundings: z.array(z.object({ invoice_id: z.uuid(), amount: z.coerce.number().positive().max(1) })).max(200),
});

/** Registra el cobro (el depósito ya llegó al banco) y lo aplica a facturas y anticipos en una sola operación. */
export async function createReceipt(values: unknown): Promise<ReceiptResult<{ id: string }>> {
  const parsed = receiptSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa el cobro." };
  const p = { ...parsed.data, applications: parsed.data.applications.filter((a) => a.amount > 0) };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_receipt_create", { p });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo registrar el cobro.") };
  return { ok: true, data: { id: data as string } };
}

/** Anula el cobro completo: sus renglones y ajustes quedan anulados con su reversa. */
export async function voidReceipt(id: string, reason: string, on: string): Promise<ReceiptResult> {
  if (!uuid.safeParse(id).success || !date.safeParse(on).success) return { ok: false, error: "Datos inválidos." };
  if (!reason.trim()) return { ok: false, error: "Escribe por qué se anula." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_receipt_void", { p_receipt: id, p_reason: reason.trim().slice(0, 500), p_date: on });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo anular el cobro.") };
  return { ok: true };
}

/** Facturas con saldo y pedidos abiertos del cliente en una moneda. */
export async function loadOpenDocs(accountId: string, currency: string): Promise<ReceiptResult<OpenDocs>> {
  if (!uuid.safeParse(accountId).success || !/^[A-Z]{3}$/.test(currency)) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_receipt_open_docs", { p_account: accountId, p_currency: currency });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudieron cargar los documentos del cliente.") };
  const d = data as OpenDocs;
  return {
    ok: true,
    data: {
      credit_days: Number(d.credit_days ?? 0),
      invoices: d.invoices.map((i) => ({ ...i, total: Number(i.total), balance: Number(i.balance) })),
      orders: d.orders.map((o) => ({ ...o, total: Number(o.total), paid: Number(o.paid), room: Number(o.room), min_needed: Number(o.min_needed) })),
    },
  };
}

/** Un cobro (para el tiempo real de la lista). */
export async function loadReceipt(id: string): Promise<ReceiptResult<Receipt | null>> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_receipts", { p_id: id });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo cargar el cobro.") };
  const row = ((data ?? []) as Receipt[])[0];
  return { ok: true, data: row ? normalizeReceipt(row) : null };
}

/** Todos los cobros (reconexión). */
export async function loadReceipts(): Promise<ReceiptResult<Receipt[]>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_receipts", { p_id: null });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudieron cargar los cobros.") };
  return { ok: true, data: ((data ?? []) as Receipt[]).map(normalizeReceipt) };
}
