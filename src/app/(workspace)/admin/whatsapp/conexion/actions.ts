"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";

/**
 * Conexión del número real por coexistencia. La lógica con Meta vive en la Edge Function
 * `whatsapp-conexion` (allí están los secretos); aquí solo se valida y se invoca con la sesión.
 * Sin revalidatePath: la pantalla se actualiza por el canal en tiempo real `whatsapp:channels:all`.
 */
export type ConnResult<T = Record<string, unknown>> = { ok: true; data: T } | { ok: false; error: string };

const DENIED = "Tu rol no tiene permiso para conectar WhatsApp.";

const connectSchema = z.object({
  code: z.string().min(10, "El registro de Meta no devolvió el código."),
  waba_id: z.string().regex(/^\d+$/, "Falta la cuenta de WhatsApp Business."),
  phone_number_id: z.string().regex(/^\d*$/).optional(),
});
const channelSchema = z.object({ channel_id: z.string().uuid() });
const syncSchema = channelSchema.extend({ kind: z.enum(["contacts", "history"]) });

async function invoke<T>(body: Record<string, unknown>): Promise<ConnResult<T>> {
  const user = await getCurrentUser();
  if (!user.permissions.has("crm.whatsapp.manage")) return { ok: false, error: DENIED };
  const supabase = await createClient();
  const { data, error } = await supabase.functions.invoke("whatsapp-conexion", { body });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    let message = "No se pudo contactar el servicio de conexión. Intenta de nuevo.";
    try {
      const j = ctx ? await ctx.json() : null;
      if (j?.error) message = j.error;
    } catch {
      // mensaje general
    }
    return { ok: false, error: message };
  }
  return { ok: true, data: data as T };
}

export type ConnectOutcome = {
  channel_id: string;
  display_phone: string;
  verified_name: string;
  coexistence: boolean;
  bot_token_ok: boolean;
  warnings: string[];
};

export async function connectNumber(input: z.input<typeof connectSchema>) {
  const parsed = connectSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos incompletos." } as const;
  return invoke<ConnectOutcome>({ action: "connect", ...parsed.data });
}

export async function checkChannel(channel_id: string) {
  const parsed = channelSchema.safeParse({ channel_id });
  if (!parsed.success) return { ok: false, error: "Canal no válido." } as const;
  return invoke<{ ok: boolean; error: string | null; meta: Record<string, unknown> | null }>({ action: "status", ...parsed.data });
}

export async function retrySync(channel_id: string, kind: "contacts" | "history") {
  const parsed = syncSchema.safeParse({ channel_id, kind });
  if (!parsed.success) return { ok: false, error: "Datos no válidos." } as const;
  return invoke<{ ok: boolean; error: string | null }>({ action: "sync", ...parsed.data });
}
