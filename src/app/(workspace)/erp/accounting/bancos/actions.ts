"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { friendlyDbError } from "@/lib/erp/inventory";
import { normalizeStatement, type BankOverview, type BookEntry, type StatementDetail } from "./shared";

export type BankResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };
const uuid = z.uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");
const money = z.coerce.number().min(0).max(10_000_000_000);

const lineSchema = z.object({
  n: z.number().int().positive(),
  date,
  description: z.string().max(400),
  detail: z.string().max(4000).nullable(),
  direction: z.enum(["abono", "cargo"]),
  amount: money.positive(),
  balance: z.number().nullable(),
  reference: z.string().max(200).nullable(),
  tracking: z.string().max(200).nullable(),
  counterparty: z.string().max(300).nullable(),
});
const statementSchema = z.object({
  file_name: z.string().max(200).nullable(),
  period_start: date,
  period_end: date,
  opening: z.number(),
  deposits: money,
  charges: money,
  closing: z.number(),
  lines: z.array(lineSchema).max(5000),
});

/** Guarda el estado de cuenta leído del PDF y empata lo que se pueda. */
export async function importStatement(accountId: string, values: unknown): Promise<BankResult<{ id: string }>> {
  if (!uuid.safeParse(accountId).success) return { ok: false, error: "Datos inválidos." };
  const parsed = statementSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: "El estado de cuenta no se leyó bien. Revisa que sea el PDF del banco." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_bank_statement_import", { p_account: accountId, p: parsed.data });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo cargar el estado de cuenta.") };
  return { ok: true, data: { id: data as string } };
}

async function call(fn: string, args: Record<string, unknown>, fallback: string): Promise<BankResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc(fn, args);
  if (error) return { ok: false, error: friendlyDbError(error, fallback) };
  return { ok: true };
}

export async function matchLine(lineId: string, kind: "cobro" | "pago" | "movimiento", docId: string) {
  if (!uuid.safeParse(lineId).success || !uuid.safeParse(docId).success) return { ok: false, error: "Datos inválidos." } as BankResult;
  return call("erp_bank_line_match", { p_line: lineId, p_kind: kind, p_id: docId }, "No se pudo empatar.");
}
export async function unmatchLine(lineId: string) {
  if (!uuid.safeParse(lineId).success) return { ok: false, error: "Datos inválidos." } as BankResult;
  return call("erp_bank_line_unmatch", { p_line: lineId }, "No se pudo deshacer.");
}
export async function closeStatement(id: string) {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Datos inválidos." } as BankResult;
  return call("erp_bank_statement_close", { p_statement: id }, "No se pudo cerrar el mes.");
}
export async function reopenStatement(id: string) {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Datos inválidos." } as BankResult;
  return call("erp_bank_statement_reopen", { p_statement: id }, "No se pudo reabrir el mes.");
}

const movementSchema = z.object({
  kind: z.enum(["comision", "iva_comision", "interes", "otro"]),
  line_id: z.preprocess((v) => (v === "" ? null : v ?? null), z.uuid().nullable()),
  bank_account_id: z.preprocess((v) => (v === "" ? null : v ?? null), z.uuid().nullable()),
  direction: z.enum(["abono", "cargo"]).nullable(),
  amount: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().positive("Escribe el importe").nullable()),
  moved_on: z.preprocess((v) => (v === "" ? null : v ?? null), date.nullable()),
  description: z.preprocess((v) => (typeof v === "string" ? v.trim() || null : null), z.string().max(300).nullable()),
  ledger_account: z.preprocess((v) => (v === "" ? null : v ?? null), z.string().max(30).nullable()),
});
/** Registra un cargo o abono propio del banco (comisión, IVA, intereses u otro), desde un renglón o suelto. */
export async function createMovement(values: unknown): Promise<BankResult<{ id: string }>> {
  const parsed = movementSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa el movimiento." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_bank_movement_create", { p: parsed.data });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo registrar el movimiento.") };
  return { ok: true, data: { id: data as string } };
}

const transferSchema = z.object({
  from_account: z.uuid({ message: "Elige la cuenta de origen" }),
  to_account: z.uuid({ message: "Elige la cuenta de destino" }),
  amount: z.coerce.number().positive("Escribe el importe"),
  moved_on: date,
  reference: z.preprocess((v) => (typeof v === "string" ? v.trim() || null : null), z.string().max(120).nullable()),
});
export async function createTransfer(values: unknown): Promise<BankResult> {
  const parsed = transferSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa el traspaso." };
  return call("erp_bank_transfer_create", { p: parsed.data }, "No se pudo registrar el traspaso.");
}

export async function voidMovement(id: string, reason: string) {
  if (!uuid.safeParse(id).success || !reason.trim()) return { ok: false, error: "Escribe el motivo." } as BankResult;
  return call("erp_bank_movement_void", { p_id: id, p_reason: reason.trim().slice(0, 500) }, "No se pudo anular el movimiento.");
}

/** Documentos de libros sin empatar del mismo lado (para empatar a mano). */
export async function loadOpenBook(accountId: string, direction: "abono" | "cargo", amount: number | null): Promise<BankResult<BookEntry[]>> {
  if (!uuid.safeParse(accountId).success) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_bank_book_open", { p_account: accountId, p_direction: direction, p_amount: amount });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudieron cargar los documentos.") };
  return { ok: true, data: ((data ?? []) as BookEntry[]).map((b) => ({ ...b, amount: Number(b.amount) })) };
}

/** Vista general (tiempo real: se vuelve a pedir completa, son pocas cuentas). */
export async function loadOverview(): Promise<BankResult<BankOverview[]>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_banks_overview");
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudieron cargar las cuentas.") };
  return { ok: true, data: ((data ?? []) as BankOverview[]).map((a) => ({ ...a, book: Number(a.book), pending_lines: Number(a.pending_lines) })) };
}

/** Conciliación completa (renglones, tránsito y cuadre) para volver a pintarla tras un cambio. */
export async function loadStatement(id: string): Promise<BankResult<StatementDetail>> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_bank_statement", { p_statement: id });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo cargar la conciliación.") };
  return { ok: true, data: normalizeStatement(data as StatementDetail) };
}
