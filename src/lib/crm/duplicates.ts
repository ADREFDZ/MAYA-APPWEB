"use server";

import { createClient } from "@/lib/supabase/server";

/** Registro que ya existe con el mismo WhatsApp, correo o RFC (detector de duplicados). */
export type DuplicateHit = {
  kind: "lead" | "cuenta" | "contacto";
  id: string;
  label: string;
  owner_name: string | null;
  matched_by: "whatsapp" | "correo" | "rfc" | "teléfono";
  can_open: boolean;
  account_id: string | null;
};

/** Busca posibles duplicados. Solo avisa: nunca bloquea un guardado. Sin datos suficientes regresa []. */
export async function checkDuplicates(input: { phone?: string | null; email?: string | null; rfc?: string | null; excludeId?: string | null }): Promise<DuplicateHit[]> {
  const phone = (input.phone ?? "").slice(0, 40);
  const email = (input.email ?? "").slice(0, 200);
  const rfc = (input.rfc ?? "").slice(0, 20);
  if (phone.replace(/\D/g, "").length < 10 && !email.includes("@") && rfc.trim().length < 12) return [];
  const exclude = input.excludeId && /^[0-9a-f-]{36}$/.test(input.excludeId) ? input.excludeId : null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("crm_find_duplicates", { p_phone: phone || null, p_email: email || null, p_rfc: rfc || null, p_exclude: exclude });
  if (error) return [];
  return (data ?? []) as DuplicateHit[];
}
