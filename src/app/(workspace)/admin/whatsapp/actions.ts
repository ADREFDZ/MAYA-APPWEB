"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { normalizePhone, E164_REGEX } from "@/lib/validation/accounts";
import { MAX_MENU_OPTIONS, botOptionFromFormData, newResponsableSchema } from "@/lib/validation/bot";

export type FlowFormState = { ok?: boolean; error?: string; warning?: string; fieldErrors?: Record<string, string[] | undefined> };

const PATH = "/whatsapp";
const DENIED = "Tu rol no tiene permiso para configurar el bot.";

async function guard() {
  const user = await getCurrentUser();
  return user.permissions.has("crm.whatsapp.manage");
}

export async function saveOption(_prev: FlowFormState, formData: FormData): Promise<FlowFormState> {
  if (!(await guard())) return { error: DENIED };
  const parsed = botOptionFromFormData(formData);
  if (!parsed.success) return { error: "Revisa los campos marcados.", fieldErrors: parsed.error.flatten().fieldErrors };

  const { id, ...data } = parsed.data;
  const supabase = await createClient();

  if (data.is_active) {
    const { count } = await supabase.from("bot_menu_options").select("id", { count: "exact", head: true }).eq("is_active", true).neq("id", id);
    if ((count ?? 0) >= MAX_MENU_OPTIONS) return { error: `WhatsApp permite máximo ${MAX_MENU_OPTIONS} opciones activas.` };
  }

  const { error } = await supabase
    .from("bot_menu_options")
    .update({
      ...data,
      routing_contact_id: data.action === "registro" ? data.routing_contact_id : null,
      // Solo los prospectos y las solicitudes para un área hacen preguntas.
      questions: data.action === "registro" || data.action === "ubicacion" ? data.questions : [],
    })
    .eq("id", id);
  if (error) return { error: error.code === "42501" ? DENIED : "No se pudo guardar. Intenta de nuevo." };
  revalidatePath(PATH, "layout");
  return { ok: true };
}

export async function addOption(): Promise<void> {
  if (!(await guard())) return;
  const supabase = await createClient();
  const { data: last } = await supabase.from("bot_menu_options").select("position").order("position", { ascending: false }).limit(1).maybeSingle();
  await supabase.from("bot_menu_options").insert({
    position: (last?.position ?? 0) + 1,
    title: "Nueva opción",
    action: "mensaje",
    reply: "Escriba aquí la respuesta para esta opción.",
    is_active: false,
  });
  revalidatePath(PATH, "layout");
}

export async function deleteOption(id: string): Promise<void> {
  if (!(await guard())) return;
  const supabase = await createClient();
  await supabase.from("bot_menu_options").delete().eq("id", id);
  revalidatePath(PATH, "layout");
}

export async function moveOption(id: string, direction: "up" | "down"): Promise<void> {
  if (!(await guard())) return;
  const supabase = await createClient();
  const { data: all } = await supabase.from("bot_menu_options").select("id, position").order("position");
  const list = all ?? [];
  const i = list.findIndex((o) => o.id === id);
  const j = direction === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= list.length) return;
  // Reasigna posiciones consecutivas con el intercambio aplicado.
  const ordered = [...list];
  [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
  for (let k = 0; k < ordered.length; k++) {
    if (ordered[k].position !== k + 1) {
      await supabase.from("bot_menu_options").update({ position: k + 1 }).eq("id", ordered[k].id);
    }
  }
  revalidatePath(PATH, "layout");
}

export async function addResponsable(_prev: FlowFormState, formData: FormData): Promise<FlowFormState> {
  if (!(await guard())) return { error: DENIED };
  const parsed = newResponsableSchema.safeParse({
    label: formData.get("label") ?? "",
    contact_name: formData.get("contact_name") ?? "",
    whatsapp_e164: normalizePhone(String(formData.get("whatsapp") ?? "")),
  });
  if (!parsed.success) return { error: "Revisa los campos marcados.", fieldErrors: parsed.error.flatten().fieldErrors };
  if (!E164_REGEX.test(parsed.data.whatsapp_e164)) {
    return { error: "Revisa los campos marcados.", fieldErrors: { whatsapp_e164: ["WhatsApp inválido; usa 10 dígitos o formato +52…"] } };
  }
  const supabase = await createClient();
  const { error } = await supabase.from("routing_contacts").insert({ kind: "persona", ...parsed.data });
  if (error) return { error: error.code === "42501" ? DENIED : "No se pudo agregar. Intenta de nuevo." };
  revalidatePath(PATH, "layout");
  return { ok: true };
}

export async function deleteResponsable(id: string): Promise<void> {
  if (!(await guard())) return;
  const supabase = await createClient();
  // Solo responsables adicionales; vendedores por región y Compras se editan, no se borran.
  await supabase.from("routing_contacts").delete().eq("id", id).eq("kind", "persona");
  revalidatePath(PATH, "layout");
}

// ---------------------------------------------------------------------------
// Solicitudes registradas por el bot
// ---------------------------------------------------------------------------
async function guardInbox() {
  const user = await getCurrentUser();
  return user.permissions.has("crm.whatsapp.manage") ? user : null;
}

export async function assignRequest(_prev: FlowFormState, formData: FormData): Promise<FlowFormState> {
  const user = await guardInbox();
  if (!user) return { error: "Tu rol no tiene permiso para asignar solicitudes." };
  const id = String(formData.get("id") ?? "");
  const contactId = String(formData.get("assigned_contact_id") ?? "");
  if (!id || !contactId) return { error: "Elige a quién se asigna." };
  const supabase = await createClient();
  // Crea el lead del vendedor (si es prospecto) y le deja el aviso, todo en una sola operación.
  const { error } = await supabase.rpc("crm_assign_request", {
    p_request_id: id,
    p_contact_id: contactId,
    p_notes: String(formData.get("notes") ?? "").trim(),
  });
  if (error) {
    if (error.code === "22023") return { error: "Ese responsable aún no tiene usuario en MAYA Systems." };
    if (error.code === "42501") return { error: "Tu rol no tiene permiso para asignar solicitudes." };
    return { error: "No se pudo asignar. Intenta de nuevo." };
  }
  // Mientras MAYA use Monday, el prospecto también se crea en «1. Leads» (ADR-126). Si falla, la asignación
  // en MAYA Systems ya quedó: solo se avisa y el error queda guardado en la solicitud.
  const warning = await pushToMonday(supabase, id);
  revalidatePath(PATH, "layout");
  revalidatePath("/crm/leads");
  return warning ? { ok: true, warning } : { ok: true };
}

async function pushToMonday(supabase: Awaited<ReturnType<typeof createClient>>, requestId: string): Promise<string | null> {
  const { data, error } = await supabase.functions.invoke("monday-leads", { body: { request_id: requestId } });
  if (!error) return data?.seller_found === false ? "Se creó en Monday, pero sin vendedor: su correo no coincide con un usuario de Monday." : null;
  let message = "No se pudo crear en Monday.";
  try {
    const ctx = (error as { context?: Response }).context;
    const j = ctx ? await ctx.json() : null;
    if (j?.error) message = `No se pudo crear en Monday: ${j.error}`;
  } catch {
    // mensaje general
  }
  return message;
}

export async function setRequestStatus(id: string, status: "nuevo" | "descartado"): Promise<void> {
  if (!(await guardInbox())) return;
  const supabase = await createClient();
  await supabase
    .from("whatsapp_requests")
    .update(status === "nuevo" ? { status, assigned_contact_id: null, assigned_by: null, assigned_at: null } : { status })
    .eq("id", id);
  revalidatePath(PATH, "layout");
}
