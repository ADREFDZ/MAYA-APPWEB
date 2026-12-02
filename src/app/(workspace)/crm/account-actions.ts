"use server";

/**
 * Editar, eliminar y archivar cuentas y contactos (Paso 1b, ADR-059).
 * Las reglas las valida la base: eliminar solo sin historia (crm_delete_*), archivar solo gerencia/admin.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { friendlyDbError } from "@/lib/erp/inventory";
import { E164_REGEX, normalizePhone } from "@/lib/validation/accounts";

type Result<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };
const uuid = z.uuid();

export async function deleteAccount(id: string): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Cuenta inválida." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("crm_delete_account", { p_account: id });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo eliminar la cuenta.") };
  revalidatePath("/crm/cuentas");
  revalidatePath("/erp/lists/clientes");
  return { ok: true };
}

export async function setAccountActive(id: string, active: boolean): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Cuenta inválida." };
  const supabase = await createClient();
  const { error } = await supabase.from("accounts").update({ is_active: active }).eq("id", id);
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo cambiar el estado.") };
  revalidatePath(`/crm/cuentas/${id}`);
  revalidatePath(`/erp/lists/clientes/${id}`);
  return { ok: true };
}

export type ContactForm = { first_name: string; last_name: string; job_title: string; email: string; phone: string; is_active: boolean; account_id: string | null };

export async function getContact(id: string): Promise<ContactForm | null> {
  if (!uuid.safeParse(id).success) return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from("contacts")
    .select("first_name, last_name, job_title, email, phone_e164, whatsapp_e164, is_active, account_id")
    .eq("id", id)
    .maybeSingle();
  if (!data) return null;
  return {
    first_name: data.first_name as string,
    last_name: (data.last_name as string | null) ?? "",
    job_title: (data.job_title as string | null) ?? "",
    email: (data.email as string | null) ?? "",
    phone: ((data.whatsapp_e164 as string | null) ?? (data.phone_e164 as string | null)) ?? "",
    is_active: Boolean(data.is_active),
    account_id: (data.account_id as string | null) ?? null,
  };
}

const opt = (max: number) => z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().trim().max(max).nullable());
const contactSchema = z.object({
  first_name: z.string().trim().min(1, "Escribe el nombre").max(100),
  last_name: opt(100),
  job_title: opt(100),
  email: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().trim().toLowerCase().email("Correo inválido").nullable()),
  phone: z.preprocess((v) => (typeof v === "string" ? normalizePhone(v) || null : v), z.string().regex(E164_REGEX, "Teléfono inválido; usa 10 dígitos o +52…").nullable()),
});

export async function updateContact(id: string, values: unknown): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Contacto inválido." };
  const parsed = contactSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa los datos del contacto." };
  const { phone, ...rest } = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contacts")
    // Apellidos y puesto no admiten vacío en la base: sin dato se guarda texto vacío.
    .update({ ...rest, last_name: rest.last_name ?? "", job_title: rest.job_title ?? "", phone_e164: phone, whatsapp_e164: phone })
    .eq("id", id)
    .select("id");
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo guardar el contacto.") };
  if (!data?.length) return { ok: false, error: "No tienes permiso para editar este contacto." };
  return { ok: true };
}

export async function deleteContact(id: string): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Contacto inválido." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("crm_delete_contact", { p_contact: id });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo eliminar el contacto.") };
  return { ok: true };
}

export async function setContactActive(id: string, active: boolean): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Contacto inválido." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("contacts").update({ is_active: active }).eq("id", id).select("id");
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo cambiar el estado.") };
  if (!data?.length) return { ok: false, error: "No tienes permiso para cambiar este contacto." };
  return { ok: true };
}
