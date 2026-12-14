"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { routingContactFromFormData } from "@/lib/validation/routing";

export type RoutingFormState = {
  ok?: boolean;
  error?: string;
  fieldErrors?: Record<string, string[] | undefined>;
};

export async function updateRoutingContact(_prev: RoutingFormState, formData: FormData): Promise<RoutingFormState> {
  const user = await getCurrentUser();
  if (!user.permissions.has("crm.whatsapp.manage")) return { error: "Tu rol no tiene permiso para configurar el ruteo." };

  const parsed = routingContactFromFormData(formData);
  if (!parsed.success) return { error: "Revisa los campos marcados.", fieldErrors: parsed.error.flatten().fieldErrors };

  const { id, contact_name, whatsapp_e164, profile_id, is_active } = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase
    .from("routing_contacts")
    .update({ contact_name, whatsapp_e164: whatsapp_e164 ?? null, profile_id: profile_id ?? null, is_active })
    .eq("id", id);

  if (error) {
    if (error.code === "42501") return { error: "Tu rol no tiene permiso para esta acción." };
    return { error: "No se pudo guardar. Intenta de nuevo." };
  }
  revalidatePath("/whatsapp", "layout");
  return { ok: true };
}
