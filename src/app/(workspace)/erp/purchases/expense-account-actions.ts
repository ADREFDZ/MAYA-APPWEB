"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { friendlyDbError } from "@/lib/erp/inventory";
import type { ActionResult } from "./actions";
import { gatherExpenseAccount, type CgData } from "./sipl/[id]/cuenta-gastos/data";
import { canManageBills } from "./shared";

/** Cuenta de gastos del agente (ADR-118). Los importes salen de lo guardado en la base; del navegador solo las elecciones. */

const uuid = z.uuid();
const bad = { ok: false as const, error: "Datos inválidos." };
const key = z.string().min(8).max(60);

/** El PDF de un CFDI que ya vino en XML no se lee con IA. */
export async function skipCfdiPdfRead(docId: string): Promise<ActionResult> {
  if (!uuid.safeParse(docId).success) return bad;
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_sipl_doc_skip_read", { p_doc: docId });
  return error ? { ok: false, error: friendlyDbError(error) } : { ok: true };
}

export async function loadExpenseAccount(siplId: string): Promise<ActionResult<CgData>> {
  if (!uuid.safeParse(siplId).success) return bad;
  const user = await getCurrentUser();
  if (!canManageBills(user.permissions)) return { ok: false, error: "No tienes permiso para registrar facturas de gasto." };
  const supabase = await createClient();
  return { ok: true, data: await gatherExpenseAccount(supabase, siplId) };
}

const choicesSchema = z.object({
  types: z.record(key, z.string().regex(/^[a-z][a-z0-9_]{1,40}$/)),
  paidBy: z.record(key, z.boolean()),
  skip: z.array(key).max(80),
  tariffs: z.record(z.uuid(), z.number().int().min(0).max(999)),
  payment: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("ninguno") }),
    z.object({ mode: z.literal("nuevo"), bank_account_id: z.uuid() }),
    z.object({ mode: z.literal("existente"), payment_id: z.uuid() }),
  ]),
});
export type CgChoices = z.infer<typeof choicesSchema>;

/** Registra todo en una sola operación (erp_cg_register): facturas, pedimento, fracciones y anticipo. */
export async function registerExpenseAccount(siplId: string, values: unknown): Promise<ActionResult<{ bills: string[]; payment: string | null; balance: number | null }>> {
  const parsed = choicesSchema.safeParse(values);
  if (!uuid.safeParse(siplId).success || !parsed.success) return bad;
  const c = parsed.data;
  const user = await getCurrentUser();
  if (!canManageBills(user.permissions)) return { ok: false, error: "No tienes permiso para registrar facturas de gasto." };
  if (c.payment.mode !== "ninguno" && !user.permissions.has("finance.payables.manage")) {
    return { ok: false, error: "El anticipo lo registra Cuentas por pagar. Quita el pago o pídeselo a Finanzas." };
  }
  const supabase = await createClient();
  const d = await gatherExpenseAccount(supabase, siplId, { types: c.types, paidBy: c.paidBy });
  const a = d.account;
  if (!a.agent) return { ok: false, error: "No se encontró la factura del agente (la cuenta de gastos en XML)." };

  const skip = new Set(c.skip);
  const bills = a.bills.filter((b) => (b.state === "nueva" || b.state === "sin_xml") && !skip.has(b.key));
  const ped = a.pedimento && !a.pedimento.registeredFolio ? a.pedimento : null;
  if (!bills.length && !ped) return { ok: false, error: "No hay facturas nuevas ni pedimento por registrar." };

  // Fracción por renglón: la partida elegida (0 = no cambiar).
  const tariffs = ped
    ? Object.entries(c.tariffs)
        .map(([lineId, seq]) => ({ lineId, p: ped.partidas.find((x) => x.seq === seq) }))
        .filter((x) => x.p?.fraction && d.lines.some((l) => l.id === x.lineId))
        .map((x) => ({ line_id: x.lineId, code: x.p!.fraction, rate: x.p!.rate ?? 0, description: x.p!.description }))
    : [];

  let payment: Record<string, unknown> | null = null;
  if (c.payment.mode === "nuevo") {
    const r = a.receipt;
    if (!r?.amount || !r.date) return { ok: false, error: "No se leyó el importe o la fecha del comprobante del anticipo." };
    if (!d.banks.some((b) => b.id === (c.payment as { bank_account_id: string }).bank_account_id)) return { ok: false, error: "Elige la cuenta bancaria de donde salió el anticipo." };
    // El mismo anticipo (importe y fecha) no se registra dos veces.
    if (d.matchedAdvance) {
      const f = d.advances.find((x) => x.id === d.matchedAdvance)?.folio;
      return { ok: false, error: `Ese anticipo ya está registrado (${f}). Elige «Usar un anticipo ya registrado».` };
    }
    payment = { bank_account_id: c.payment.bank_account_id, date: r.date, amount: r.amount, reference: r.reference };
  } else if (c.payment.mode === "existente") {
    if (!d.advances.some((x) => x.id === (c.payment as { payment_id: string }).payment_id)) return { ok: false, error: "El anticipo elegido ya no tiene saldo." };
    payment = { existing_id: c.payment.payment_id };
  }

  const { data, error } = await supabase.rpc("erp_cg_register", {
    p_sipl: siplId,
    p: {
      agent: a.agent,
      bills: bills.map((b) => ({
        uuid: b.source === "xml" || /^[0-9A-F-]{36}$/.test(b.key) ? b.key : null,
        vendor_rfc: b.vendor.rfc, vendor_name: b.vendor.name, number: b.number, date: b.date, currency: b.currency, fx: b.fx,
        subtotal: b.subtotal, iva: b.iva, iva_rate: b.ivaRate, total: b.total, lines: b.lines, expense_type: b.expenseType,
        paid_by_agent: b.paidByAgent && !b.isAgent,
      })),
      pedimento: ped ? { number: ped.number, date: ped.paidOn, dta: ped.dta, prv: ped.prv, igi: ped.igi, other: ped.other, iva: ped.iva, total: ped.total } : null,
      tariffs,
      payment,
      // Las facturas que no se registran dejan su documento sin usar.
      docs: d.usedDocs.filter((id) => !a.bills.some((b) => skip.has(b.key) && b.docIds.includes(id))),
    },
  });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo registrar la cuenta de gastos.") };
  revalidatePath(`/erp/purchases/sipl/${siplId}`);
  const res = data as { bills: string[]; payment: string | null; balance: number | null };
  return { ok: true, data: { bills: res.bills ?? [], payment: res.payment ?? null, balance: res.balance == null ? null : Number(res.balance) } };
}
