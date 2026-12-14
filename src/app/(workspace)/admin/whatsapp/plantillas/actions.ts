"use server";

import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";

/**
 * Plantillas de WhatsApp. La lógica con Meta vive en la Edge Function `whatsapp-plantillas`
 * (allí está el token); aquí solo se revisa el permiso y se invoca con la sesión.
 * Sin revalidatePath: la lista se actualiza por el canal en tiempo real `whatsapp:templates:all`.
 */
export type TplResult = { ok: true } | { ok: false; error: string };

export type NewTemplate = { name: string; category: "UTILITY" | "MARKETING"; language: string; body: string; examples: string[]; buttons: string[] };

async function invoke(body: Record<string, unknown>): Promise<TplResult> {
  const user = await getCurrentUser();
  if (!user.permissions.has("crm.whatsapp.manage")) return { ok: false, error: "Tu rol no tiene permiso para manejar plantillas." };
  const supabase = await createClient();
  const { error } = await supabase.functions.invoke("whatsapp-plantillas", { body });
  if (!error) return { ok: true };
  const ctx = (error as { context?: Response }).context;
  try {
    const j = ctx ? await ctx.json() : null;
    if (j?.error) return { ok: false, error: String(j.error) };
  } catch {
    // mensaje general
  }
  return { ok: false, error: "No se pudo contactar el servicio de plantillas. Intenta de nuevo." };
}

export async function createTemplate(t: NewTemplate): Promise<TplResult> {
  if (
    typeof t?.name !== "string" ||
    typeof t.body !== "string" ||
    t.body.length > 1024 ||
    !Array.isArray(t.examples) ||
    t.examples.length > 10 ||
    !Array.isArray(t.buttons) ||
    t.buttons.length > 3
  )
    return { ok: false, error: "Revisa los datos de la plantilla." };
  return invoke({
    action: "create",
    name: t.name,
    category: t.category,
    language: t.language,
    body: t.body,
    examples: t.examples.map((e) => String(e).slice(0, 200)),
    buttons: t.buttons.map((b) => String(b).slice(0, 25)),
  });
}

export async function syncTemplates(): Promise<TplResult> {
  return invoke({ action: "sync" });
}

export async function deleteTemplate(id: string): Promise<TplResult> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return { ok: false, error: "Plantilla no válida." };
  return invoke({ action: "delete", id });
}
