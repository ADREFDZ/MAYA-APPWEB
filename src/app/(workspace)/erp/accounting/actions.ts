"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { AMOUNT_KEYS, AUX_KINDS, CLASSES } from "@/lib/erp/accounting";

export type AccResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

/** Mensaje claro para el usuario: los de la base (22023, 23514) ya vienen en español; permisos y el resto, genérico. */
function fail(error: { code?: string; message?: string } | null, fallback = "No se pudo guardar. Intenta de nuevo."): AccResult<never> {
  if (!error) return { ok: false, error: fallback };
  if (error.code === "42501") return { ok: false, error: /cerrado|no se editan|no se borran|no se cambian/i.test(error.message ?? "") ? error.message! : "Sin permiso de contabilidad." };
  if (["22023", "23514", "P0002", "23505"].includes(error.code ?? "")) return { ok: false, error: error.code === "23505" ? "Ya existe una cuenta con ese número." : (error.message ?? fallback) };
  return { ok: false, error: fallback };
}

const code = z.string().trim().regex(/^[0-9][0-9A-Za-z. -]{1,24}$/, "Número de cuenta no válido.");

const accountSchema = z.object({
  code,
  name: z.string().trim().min(2, "Escribe el nombre.").max(160),
  parent_code: z.string().trim().max(25).nullable(),
  class: z.enum(CLASSES as [string, ...string[]]),
  nature: z.enum(["deudora", "acreedora"]),
  currency_code: z.enum(["MXN", "USD", "EUR"]),
  sat_code: z.string().trim().regex(/^([0-9]{3}(\.[0-9]{2})?)?$/, "Código agrupador como 102 o 102.01.").max(6),
  link_kind: z.enum(AUX_KINDS as [string, ...string[]]),
  accepts_entries: z.boolean(),
  is_active: z.boolean(),
});

export async function saveAccount(values: unknown, isNew: boolean): Promise<AccResult> {
  const p = accountSchema.safeParse(values);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Revisa la cuenta." };
  if (p.data.parent_code === p.data.code) return { ok: false, error: "Una cuenta no puede ser su propia cuenta padre." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("acc_account_save", { p: { ...p.data, parent_code: p.data.parent_code || null }, p_is_new: isNew });
  return error ? fail(error) : { ok: true };
}

const ruleLine = z.object({
  side: z.enum(["cargo", "abono"]),
  account_code: code,
  account_code_usd: code.nullable().optional(),
  amount_key: z.enum(AMOUNT_KEYS as [string, ...string[]]),
  aux_kind: z.enum(AUX_KINDS as [string, ...string[]]),
  fx_basis: z.enum(["documento", "origen"]).default("documento"),
});

export async function saveRule(ruleCode: string, lines: unknown, notes: string): Promise<AccResult> {
  const c = z.string().regex(/^[A-Z][0-9]{1,2}$/).safeParse(ruleCode);
  const l = z.array(ruleLine).max(20).safeParse(lines);
  if (!c.success || !l.success) return { ok: false, error: "Revisa los renglones de la regla." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("acc_rule_save", { p_code: c.data, p_lines: l.data, p_notes: String(notes ?? "").slice(0, 2000) });
  return error ? fail(error) : { ok: true };
}

export async function validateRule(ruleCode: string, ok: boolean): Promise<AccResult> {
  if (!/^[A-Z][0-9]{1,2}$/.test(ruleCode)) return { ok: false, error: "Regla no válida." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("acc_rule_validate", { p_code: ruleCode, p_ok: ok });
  return error ? fail(error) : { ok: true };
}

export async function setStrictMode(on: boolean): Promise<AccResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("acc_set_strict", { p_on: on === true });
  return error ? fail(error) : { ok: true };
}

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const manualSchema = z.object({
  date,
  memo: z.string().trim().min(10, "Escribe por qué se hace la póliza (mínimo 10 caracteres).").max(1000),
  lines: z.array(z.object({ account_code: code, debit: z.number().min(0).max(1e13), credit: z.number().min(0).max(1e13) })).min(2).max(40),
});

export async function createManualEntry(values: unknown): Promise<AccResult<{ id: string }>> {
  const p = manualSchema.safeParse(values);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Revisa la póliza." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("acc_entry_manual", { p_date: p.data.date, p_memo: p.data.memo, p_lines: p.data.lines });
  return error ? fail(error) : { ok: true, data: { id: String(data) } };
}

export async function reverseEntry(id: string, reason: string): Promise<AccResult<{ id: string }>> {
  if (!z.uuid().safeParse(id).success) return { ok: false, error: "Póliza no válida." };
  const r = String(reason ?? "").trim();
  if (r.length < 5) return { ok: false, error: "Escribe el motivo de la reversa." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("acc_entry_reverse", { p_id: id, p_reason: r.slice(0, 300) });
  return error ? fail(error) : { ok: true, data: { id: String(data) } };
}

export async function closePeriod(period: string): Promise<AccResult> {
  if (!date.safeParse(period).success) return { ok: false, error: "Mes no válido." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("acc_period_close", { p_period: period });
  return error ? fail(error) : { ok: true };
}

export async function reopenPeriod(period: string, reason: string): Promise<AccResult> {
  if (!date.safeParse(period).success) return { ok: false, error: "Mes no válido." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("acc_period_reopen", { p_period: period, p_reason: String(reason ?? "").trim().slice(0, 300) });
  return error ? fail(error) : { ok: true };
}

export async function setStartPeriod(period: string): Promise<AccResult> {
  if (!/^\d{4}-\d{2}-01$/.test(period)) return { ok: false, error: "Mes no válido." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("acc_set_start", { p_period: period });
  return error ? fail(error) : { ok: true };
}

/** Genera las pólizas que quedaron pendientes (cuando su regla ya está validada). */
export async function retryPending(): Promise<AccResult<{ posted: number; left: number }>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("acc_pending_retry");
  if (error) return fail(error);
  const d = (data ?? {}) as { posted?: number; left?: number };
  return { ok: true, data: { posted: Number(d.posted ?? 0), left: Number(d.left ?? 0) } };
}
