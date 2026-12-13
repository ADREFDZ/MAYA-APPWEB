"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { botMessageFromFormData, botSettingsFromFormData } from "@/lib/validation/bot";

export type BotFormState = { ok?: boolean; error?: string; fieldErrors?: Record<string, string[] | undefined> };

const DENIED: BotFormState = { error: "Tu rol no tiene permiso para configurar el bot." };

export async function updateBotMessage(_prev: BotFormState, formData: FormData): Promise<BotFormState> {
  const user = await getCurrentUser();
  if (!user.permissions.has("crm.whatsapp.manage")) return DENIED;

  const supabase = await createClient();
  const key = String(formData.get("key") ?? "");
  const { data: current, error: readErr } = await supabase
    .from("bot_messages")
    .select("key, buttons, list_button, is_optional")
    .eq("key", key)
    .single();
  if (readErr || !current) return { error: "No se encontró el mensaje." };

  // La bienvenida ya no lleva botones fijos: sus opciones se editan en «Flujo».
  const isWelcome = key === "bienvenida";
  const buttonIds = !isWelcome && Array.isArray(current.buttons) ? (current.buttons as { id: string }[]).map((b) => b.id) : [];
  const parsed = botMessageFromFormData(formData, buttonIds, isWelcome || current.list_button !== null);
  if (!parsed.success) return { error: "Revisa los campos marcados.", fieldErrors: parsed.error.flatten().fieldErrors };

  const { error } = await supabase
    .from("bot_messages")
    .update({
      body: parsed.data.body,
      buttons: parsed.data.buttons,
      list_button: parsed.data.list_button,
      // Los mensajes obligatorios del flujo siempre quedan activos.
      is_active: current.is_optional ? parsed.data.is_active : true,
    })
    .eq("key", key);
  if (error) return { error: error.code === "42501" ? DENIED.error : "No se pudo guardar. Intenta de nuevo." };

  revalidatePath("/whatsapp", "layout");
  return { ok: true };
}

export async function updateBotSettings(_prev: BotFormState, formData: FormData): Promise<BotFormState> {
  const user = await getCurrentUser();
  if (!user.permissions.has("crm.whatsapp.manage")) return DENIED;

  const parsed = botSettingsFromFormData(formData);
  if (!parsed.success) {
    const first = parsed.error.issues[0]?.message;
    return { error: first ?? "Revisa los campos marcados.", fieldErrors: parsed.error.flatten().fieldErrors };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("bot_settings").update(parsed.data).eq("id", 1);
  if (error) return { error: error.code === "42501" ? DENIED.error : "No se pudo guardar. Intenta de nuevo." };

  revalidatePath("/whatsapp", "layout");
  return { ok: true };
}
