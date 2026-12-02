"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { parseFieldValue } from "@/lib/validation/crm";
import { accentOr } from "@/lib/search";

/**
 * Proyectos (deals) y sus contactos.
 * - Un lead puede generar varios deals: un deal = un proyecto.
 * - Un mismo proyecto con varias partes (arquitecto, constructora, cliente final) es UN deal con varios contactos.
 * - Antes de crear, se buscan parecidos en todo el CRM; si es de otra vendedora solo se avisa (decisión del 2 dic 2026).
 */
type Result<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };
const uuid = z.uuid();
const clean = (s: unknown, max = 200) => String(s ?? "").trim().slice(0, max);

export type SimilarHit = {
  kind: "deal" | "lead" | "contact";
  id: string;
  name: string;
  location: string | null;
  stage: string | null;
  owner_id: string | null;
  owner_name: string | null;
  reason: string;
  can_open: boolean;
  mine: boolean;
};

export async function findSimilar(input: { text?: string; location?: string; phone?: string; email?: string; exclude?: string | null }): Promise<SimilarHit[]> {
  const text = clean(input.text, 120);
  const phone = clean(input.phone, 30);
  const email = clean(input.email, 120);
  if (text.length < 3 && phone.replace(/\D/g, "").length < 10 && !email.includes("@")) return [];
  const user = await getCurrentUser();
  const supabase = await createClient();
  const { data } = await supabase.rpc("crm_find_similar", {
    p_text: text || null,
    p_location: clean(input.location, 80) || null,
    p_phone: phone || null,
    p_email: email || null,
    p_exclude: input.exclude && uuid.safeParse(input.exclude).success ? input.exclude : null,
  });
  return ((data ?? []) as Omit<SimilarHit, "mine">[]).map((h) => ({ ...h, mine: h.owner_id === user.id }));
}

export type LeadDeal = { id: string; name: string; stage: string; owner_id: string | null; value_mxn: number | null; location: string | null };

/** Deals que salieron de este lead (solo los que la persona puede ver). */
export async function listLeadDeals(leadId: string): Promise<LeadDeal[]> {
  if (!uuid.safeParse(leadId).success) return [];
  const supabase = await createClient();
  const { data } = await supabase.from("deals").select("id, name, stage, owner_id, value_mxn, location").eq("lead_id", leadId).order("created_at");
  return (data ?? []) as LeadDeal[];
}

export async function createDealFromLead(input: {
  leadId: string;
  name: string;
  businessLine: string;
  location?: string;
  contactId?: string | null;
  role?: string;
}): Promise<Result<{ dealId: string }>> {
  if (!uuid.safeParse(input.leadId).success) return { ok: false, error: "Lead inválido." };
  const name = clean(input.name);
  if (name.length < 2) return { ok: false, error: "Escribe el nombre del proyecto." };
  const line = parseFieldValue("deal", "business_line", input.businessLine);
  if (!line.ok || !line.value) return { ok: false, error: "Elige la línea de negocio." };
  const contact = input.contactId && uuid.safeParse(input.contactId).success ? input.contactId : null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("crm_create_deal_from_lead", {
    p_lead: input.leadId,
    p_name: name,
    p_business_line: line.value,
    p_location: clean(input.location, 120) || null,
    p_account: null,
    p_contact: contact,
    p_role: clean(input.role, 40) || "otro",
  });
  if (error) return { ok: false, error: error.code === "42501" || error.code === "22023" ? error.message : "No se pudo crear el deal." };
  revalidatePath("/crm/deals");
  return { ok: true, data: { dealId: String(data) } };
}

export type DealContact = {
  contact_id: string;
  role: string;
  is_primary: boolean;
  name: string;
  phone: string | null;
  email: string | null;
  account: string | null;
};

export async function listDealContacts(dealId: string): Promise<DealContact[]> {
  if (!uuid.safeParse(dealId).success) return [];
  const supabase = await createClient();
  const { data } = await supabase
    .from("deal_contacts")
    .select("contact_id, role, is_primary, contact:contacts(first_name, last_name, whatsapp_e164, phone_e164, email, account:accounts(legal_name, trade_name))")
    .eq("deal_id", dealId)
    .order("is_primary", { ascending: false })
    .order("created_at");
  return (data ?? []).map((r) => {
    const c = r.contact as unknown as {
      first_name: string;
      last_name: string;
      whatsapp_e164: string | null;
      phone_e164: string | null;
      email: string | null;
      account: { legal_name: string; trade_name: string | null } | null;
    } | null;
    return {
      contact_id: r.contact_id as string,
      role: r.role as string,
      is_primary: Boolean(r.is_primary),
      name: c ? [c.first_name, c.last_name].filter(Boolean).join(" ") : "Contacto",
      phone: c?.whatsapp_e164 ?? c?.phone_e164 ?? null,
      email: c?.email ?? null,
      account: c?.account ? c.account.trade_name || c.account.legal_name : null,
    };
  });
}

export async function searchContacts(q: string): Promise<{ id: string; name: string; detail: string | null }[]> {
  const term = q.trim().replace(/[%_,()]/g, " ").slice(0, 60);
  if (term.length < 2) return [];
  const supabase = await createClient();
  const digits = term.replace(/\D/g, "");
  // Sin importar acentos: «sofia» encuentra «Sofía» (ADR-058).
  const ors = [accentOr(["first_name", "last_name", "email"], term)];
  if (digits.length >= 4) ors.push(`whatsapp_e164.ilike.%${digits}%`, `phone_e164.ilike.%${digits}%`);
  const { data } = await supabase
    .from("contacts")
    .select("id, first_name, last_name, email, whatsapp_e164, account:accounts(legal_name, trade_name)")
    .eq("is_active", true)
    .or(ors.join(","))
    .limit(10);
  return (data ?? []).map((c) => {
    const a = c.account as unknown as { legal_name: string; trade_name: string | null } | null;
    return {
      id: c.id as string,
      name: [c.first_name, c.last_name].filter(Boolean).join(" "),
      detail: [a ? a.trade_name || a.legal_name : null, c.whatsapp_e164, c.email].filter(Boolean).join(" · ") || null,
    };
  });
}

export async function createContact(input: { firstName: string; lastName?: string; phone?: string; email?: string }): Promise<Result<{ id: string; name: string }>> {
  const first = clean(input.firstName, 80);
  if (first.length < 2) return { ok: false, error: "Escribe el nombre." };
  const last = clean(input.lastName, 80);
  let phone: string | null = null;
  if (clean(input.phone)) {
    const p = parseFieldValue("lead", "whatsapp_e164", input.phone);
    if (!p.ok) return { ok: false, error: p.error };
    phone = (p.value as string | null) ?? null;
  }
  const email = clean(input.email, 120).toLowerCase() || null;
  if (email && !z.email().safeParse(email).success) return { ok: false, error: "El correo no es válido." };
  const user = await getCurrentUser();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contacts")
    .insert({ first_name: first, last_name: last, whatsapp_e164: phone, email, owner_id: user.id })
    .select("id")
    .single();
  if (error) return { ok: false, error: error.code === "42501" ? "Tu rol no puede crear contactos." : "No se pudo crear el contacto." };
  return { ok: true, data: { id: data.id as string, name: [first, last].filter(Boolean).join(" ") } };
}

export async function addDealContact(dealId: string, contactId: string, role: string): Promise<Result> {
  if (!uuid.safeParse(dealId).success || !uuid.safeParse(contactId).success) return { ok: false, error: "Datos inválidos." };
  const r = clean(role, 40) || "otro";
  if (!/^[a-z0-9_]{2,40}$/.test(r)) return { ok: false, error: "Rol inválido." };
  const supabase = await createClient();
  const { count } = await supabase.from("deal_contacts").select("contact_id", { count: "exact", head: true }).eq("deal_id", dealId);
  const { error } = await supabase.from("deal_contacts").insert({ deal_id: dealId, contact_id: contactId, role: r, is_primary: !count });
  if (error) return { ok: false, error: error.code === "23505" ? "Ese contacto ya está en el deal." : error.code === "42501" ? "No puedes editar este deal." : "No se pudo agregar el contacto." };
  return { ok: true };
}

export async function updateDealContact(dealId: string, contactId: string, patch: { role?: string; primary?: boolean }): Promise<Result> {
  if (!uuid.safeParse(dealId).success || !uuid.safeParse(contactId).success) return { ok: false, error: "Datos inválidos." };
  if (patch.role && !/^[a-z0-9_]{2,40}$/.test(patch.role)) return { ok: false, error: "Rol inválido." };
  const supabase = await createClient();
  if (patch.role) {
    const { error } = await supabase.from("deal_contacts").update({ role: patch.role }).eq("deal_id", dealId).eq("contact_id", contactId);
    if (error) return { ok: false, error: "No se pudo guardar." };
  }
  if (patch.primary) {
    // En una sola operación: el principal es el contacto que toma la cotización (ADR-057).
    const { error } = await supabase.rpc("crm_set_deal_primary_contact", { p_deal: dealId, p_contact: contactId });
    if (error) return { ok: false, error: error.code === "42501" ? "No puedes editar este deal." : "No se pudo cambiar el contacto principal." };
  }
  return { ok: true };
}

/**
 * Crea la cuenta del cliente desde el deal y la liga (Paso 1, ADR-057).
 * Solo lo mínimo: nombre y si es empresa o persona; el resto se completa en la ficha de la cuenta.
 */
export async function createAccountForDeal(dealId: string, name: string, kind: "empresa" | "persona"): Promise<Result<{ id: string; name: string }>> {
  if (!uuid.safeParse(dealId).success) return { ok: false, error: "Datos inválidos." };
  const legal = clean(name, 200);
  if (legal.length < 2) return { ok: false, error: "Escribe el nombre de la cuenta." };
  if (kind !== "empresa" && kind !== "persona") return { ok: false, error: "Tipo inválido." };
  const user = await getCurrentUser();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("accounts")
    .insert({ legal_name: legal, kind, is_customer: true, owner_id: user.id })
    .select("id")
    .single();
  if (error) return { ok: false, error: error.code === "42501" ? "Tu rol no puede crear cuentas." : "No se pudo crear la cuenta." };
  const link = await supabase.rpc("crm_set_deal_customer", { p_deal: dealId, p_account: data.id, p_contact: null });
  if (link.error) return { ok: false, error: "La cuenta se creó, pero no se pudo ligar al deal. Ligala con «Ligar cuenta»." };
  await supabase.rpc("erp_deal_quotes_sync_account", { p_deal: dealId });
  revalidatePath("/crm/cuentas");
  return { ok: true, data: { id: data.id as string, name: legal } };
}

export async function removeDealContact(dealId: string, contactId: string): Promise<Result> {
  if (!uuid.safeParse(dealId).success || !uuid.safeParse(contactId).success) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { error } = await supabase.from("deal_contacts").delete().eq("deal_id", dealId).eq("contact_id", contactId);
  if (error) return { ok: false, error: "No se pudo quitar el contacto." };
  return { ok: true };
}
