"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { friendlyDbError } from "@/lib/erp/inventory";
import { QUOTE_SELECT, type QuoteRow } from "./shared";
import { accentOr, cleanSearchTerm } from "@/lib/search";

export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

const uuid = z.uuid();

// ---------------------------------------------------------------------------
// Cliente del deal (Fase 2 · paso 1)
// ---------------------------------------------------------------------------
export async function searchAccounts(q: string): Promise<{ id: string; name: string; code: string | null }[]> {
  const supabase = await createClient();
  const term = cleanSearchTerm(q);
  let query = supabase.from("accounts").select("id, code, legal_name, trade_name").eq("is_active", true).eq("is_customer", true).order("legal_name").limit(20);
  // Sin importar acentos: «publico» encuentra «Público» (ADR-058).
  if (term) query = query.or(accentOr(["legal_name", "trade_name", "code"], term));
  const { data } = await query;
  return (data ?? []).map((a) => ({ id: a.id as string, code: (a.code as string | null) ?? null, name: ((a.trade_name as string | null) || (a.legal_name as string)) as string }));
}

export async function listContacts(accountId: string): Promise<{ id: string; name: string }[]> {
  if (!uuid.safeParse(accountId).success) return [];
  const supabase = await createClient();
  const { data } = await supabase.from("contacts").select("id, first_name, last_name").eq("account_id", accountId).eq("is_active", true).order("first_name");
  return (data ?? []).map((c) => ({ id: c.id as string, name: [c.first_name, c.last_name].filter(Boolean).join(" ") }));
}

export async function setDealCustomer(dealId: string, accountId: string | null, contactId: string | null): Promise<ActionResult> {
  if (!uuid.safeParse(dealId).success || (accountId && !uuid.safeParse(accountId).success) || (contactId && !uuid.safeParse(contactId).success)) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("crm_set_deal_customer", { p_deal: dealId, p_account: accountId, p_contact: contactId });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo ligar el cliente.") };
  // Las cotizaciones abiertas del deal toman la nueva cuenta (p. ej. de Público en general al cliente real, ADR-058).
  const sync = await supabase.rpc("erp_deal_quotes_sync_account", { p_deal: dealId });
  if (sync.error) return { ok: false, error: "Se ligó la cuenta, pero no se pudo actualizar en las cotizaciones abiertas." };
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Cotizaciones (Fase 2 · paso 2)
// ---------------------------------------------------------------------------
export async function listDealQuotes(dealId: string): Promise<QuoteRow[]> {
  if (!uuid.safeParse(dealId).success) return [];
  const supabase = await createClient();
  const { data } = await supabase.from("quotes").select(QUOTE_SELECT).eq("deal_id", dealId).order("version", { ascending: false });
  return (data ?? []) as unknown as QuoteRow[];
}

export async function createQuote(dealId: string, opts: { currency_code: string; copy_from?: string | null }): Promise<ActionResult<{ id: string }>> {
  const user = await getCurrentUser();
  if (!user.permissions.has("erp.orders.manage")) return { ok: false, error: "No tienes permiso para cotizar." };
  if (!uuid.safeParse(dealId).success || !/^[A-Z]{3}$/.test(opts.currency_code) || (opts.copy_from && !uuid.safeParse(opts.copy_from).success)) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_quote_create", { p_deal: dealId, p: { currency_code: opts.currency_code, copy_from: opts.copy_from ?? null } });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo crear la cotización.") };
  return { ok: true, data: { id: data as string } };
}

const lineSchema = z.object({
  line_kind: z.enum(["piedra", "sobre_pedido", "accesorio", "otro"]),
  product_id: z.uuid().nullable(),
  description: z.string().trim().min(1, "Cada línea necesita descripción").max(300),
  unit_code: z.string().regex(/^[A-Z0-9]{1,10}$/),
  qty: z.coerce.number().positive("La cantidad debe ser mayor a 0").max(1_000_000),
  unit_price: z.coerce.number().min(0, "El precio no puede ser negativo").max(100_000_000),
  discount_pct: z.coerce.number().min(0).max(100, "El descuento va de 0 a 100%"),
  notes: z.string().trim().max(500).nullable(),
  stock_unit_ids: z.array(z.uuid()).max(200),
  sold_as: z.boolean().default(false),
  hide_line: z.boolean().default(false),
  purchasing_note: z.string().trim().max(300).nullable().default(null),
});
const saveSchema = z.object({
  currency_code: z.string().regex(/^[A-Z]{3}$/),
  tax_code: z.string().min(1).max(20),
  payment_terms_code: z.string().max(30).nullable(),
  contact_id: z.uuid().nullable(),
  notes: z.string().max(2000).nullable(),
  internal_notes: z.string().max(2000).nullable(),
  // Como la cotización de SPS (ADR-048)
  expiry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  customer_po: z.string().trim().max(80).nullable(),
  project_name: z.string().trim().max(200).nullable(),
  fulfillment_type: z.enum(["entrega", "recoge", "dropship"]),
  ship_to: z.string().trim().max(500).nullable(),
  end_use_segment: z.enum(["arquitecto", "interiorista", "constructor", "desarrollador", "particular", "distribuidor", "otro"]).nullable(),
  project_type: z.enum(["stock", "origen"]),
  secondary_owner_id: z.uuid().nullable(),
  lines: z.array(lineSchema).max(200),
});

export async function saveQuote(id: string, values: unknown): Promise<ActionResult> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Cotización inválida." };
  const parsed = saveSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa la cotización." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_quote_save", { p_quote: id, p: parsed.data });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo guardar la cotización.") };
  return { ok: true };
}

export async function submitQuote(id: string): Promise<ActionResult<{ status: string }>> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Cotización inválida." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_quote_submit", { p_quote: id });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo mandar a revisión.") };
  return { ok: true, data: { status: data as string } };
}

export async function approveQuote(id: string, approve: boolean, notes?: string): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user.permissions.has("erp.discounts.approve")) return { ok: false, error: "No tienes permiso para aprobar descuentos." };
  if (!uuid.safeParse(id).success) return { ok: false, error: "Cotización inválida." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_quote_approve", { p_quote: id, p_approve: approve, p_notes: notes?.trim().slice(0, 1000) || null });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo guardar la decisión.") };
  return { ok: true };
}

export async function markQuoteSent(id: string): Promise<ActionResult> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Cotización inválida." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_quote_mark_sent", { p_quote: id });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo marcar como enviada.") };
  return { ok: true };
}

/** Elimina una cotización en borrador que nunca se envió (ADR-059). La base valida estado y permisos. */
export async function deleteDraftQuote(id: string): Promise<ActionResult> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_quote_delete_draft", { p_quote: id });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo eliminar la cotización.") };
  return { ok: true };
}

export async function closeQuote(id: string, status: "cancelada" | "rechazada"): Promise<ActionResult> {
  if (!uuid.safeParse(id).success || !["cancelada", "rechazada"].includes(status)) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_quote_close", { p_quote: id, p_status: status });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo cerrar la cotización.") };
  return { ok: true };
}

export async function accountLabel(id: string): Promise<string | null> {
  if (!uuid.safeParse(id).success) return null;
  const supabase = await createClient();
  const { data } = await supabase.from("accounts").select("legal_name, trade_name").eq("id", id).maybeSingle();
  return data ? ((data.trade_name as string | null) || (data.legal_name as string)) : null;
}

// ---------------------------------------------------------------------------
// Precio mínimo en la cotización (ADR-116)
// ---------------------------------------------------------------------------
export type FloorCheck = {
  /** Quien ve costos recibe costo y mínimo; el vendedor solo «debajo del mínimo». */
  costs: boolean;
  items: { key: string; below: boolean; min: number | null; cost: number | null }[];
};
const floorSchema = z.object({
  currency: z.enum(["MXN", "USD"]),
  items: z.array(z.object({ key: z.string().max(80), product_id: z.uuid(), price: z.number().min(0).max(1e9) })).max(300),
});

/** Revisa los precios netos de la cotización contra el mínimo de cada material. Nunca bloquea: solo avisa. */
export async function checkPriceFloors(currency: string, items: unknown): Promise<ActionResult<FloorCheck>> {
  const parsed = floorSchema.safeParse({ currency, items });
  if (!parsed.success) return { ok: false, error: "Datos inválidos." };
  if (!parsed.data.items.length) return { ok: true, data: { costs: false, items: [] } };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_price_floor_check", { p_currency: parsed.data.currency, p_items: parsed.data.items });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo revisar el precio mínimo.") };
  const d = (data ?? {}) as { costs?: boolean; items?: { key: string; below: boolean; min: number | null; cost: number | null }[] };
  return {
    ok: true,
    data: {
      costs: !!d.costs,
      items: (d.items ?? []).map((x) => ({ key: x.key, below: !!x.below, min: x.min == null ? null : Number(x.min), cost: x.cost == null ? null : Number(x.cost) })),
    },
  };
}
