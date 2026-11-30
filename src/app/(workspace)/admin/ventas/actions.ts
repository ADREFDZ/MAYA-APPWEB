"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";

export type TeamResult = { ok: true } | { ok: false; error: string };

const REGIONS = ["centro", "norte", "occidente", "bajio", "sureste"] as const;
const memberSchema = z.object({
  userId: z.uuid(),
  inTeam: z.boolean(),
  region: z.enum(REGIONS).nullable(),
});

/** Agrega, quita o cambia de región a una persona del equipo de ventas. */
export async function setTeamMember(input: { userId: string; inTeam: boolean; region: string | null }): Promise<TeamResult> {
  const user = await getCurrentUser();
  if (!user.permissions.has("crm.config.manage")) return { ok: false, error: "Solo administración y gerencia pueden cambiar el equipo." };
  const parsed = memberSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Datos no válidos." };
  const { userId, inTeam, region } = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase
    .from("crm_sales_team")
    .upsert({ user_id: userId, is_active: inTeam, region, updated_at: new Date().toISOString(), updated_by: user.id }, { onConflict: "user_id" });
  if (error) return { ok: false, error: "No se pudo guardar el cambio." };
  revalidatePath("/admin/ventas");
  revalidatePath("/crm/leads");
  revalidatePath("/crm/deals");
  return { ok: true };
}
