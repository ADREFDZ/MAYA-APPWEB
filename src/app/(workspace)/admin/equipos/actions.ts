"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { TEAM_REGIONS } from "@/lib/crm/teams";

/** Equipos del CRM (crm_teams / crm_team_members). Solo crm.config.manage; RLS lo vuelve a revisar. */
type Result<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };
const uuid = z.uuid();
const HEX = /^#[0-9a-fA-F]{6}$/;

async function guard(): Promise<string | null> {
  const user = await getCurrentUser();
  return user.permissions.has("crm.config.manage") ? null : "Solo administración y gerencia pueden cambiar los equipos.";
}

const teamSchema = z.object({
  name: z.string().trim().min(2, "Escribe el nombre del equipo.").max(60),
  description: z.string().trim().max(300).optional(),
  color: z.string().regex(HEX).optional(),
  leaderId: z.uuid().nullable().optional(),
});

export async function createTeam(input: z.input<typeof teamSchema>): Promise<Result<{ id: string }>> {
  const denied = await guard();
  if (denied) return { ok: false, error: denied };
  const p = teamSchema.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Datos inválidos." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("crm_teams")
    .insert({ name: p.data.name, description: p.data.description || null, color: p.data.color ?? "#7E7C77", leader_id: p.data.leaderId ?? null })
    .select("id")
    .single();
  if (error) return { ok: false, error: error.code === "23505" ? "Ya existe un equipo con ese nombre." : "No se pudo crear el equipo." };
  return { ok: true, data: { id: data.id as string } };
}

export async function updateTeam(id: string, input: z.input<typeof teamSchema>): Promise<Result> {
  const denied = await guard();
  if (denied) return { ok: false, error: denied };
  const p = teamSchema.safeParse(input);
  if (!uuid.safeParse(id).success || !p.success) return { ok: false, error: p.success ? "Equipo inválido." : (p.error.issues[0]?.message ?? "Datos inválidos.") };
  const supabase = await createClient();
  const { error } = await supabase
    .from("crm_teams")
    .update({ name: p.data.name, description: p.data.description || null, color: p.data.color, leader_id: p.data.leaderId ?? null })
    .eq("id", id);
  if (error) return { ok: false, error: error.code === "23505" ? "Ya existe un equipo con ese nombre." : "No se pudo guardar." };
  return { ok: true };
}

export async function deleteTeam(id: string): Promise<Result> {
  const denied = await guard();
  if (denied) return { ok: false, error: denied };
  if (!uuid.safeParse(id).success) return { ok: false, error: "Equipo inválido." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("crm_teams").delete().eq("id", id).eq("is_system", false).select("id");
  if (error || !data?.length) return { ok: false, error: "No se pudo borrar (el equipo Vendedores no se borra)." };
  return { ok: true };
}

export async function setMember(teamId: string, userId: string, inTeam: boolean): Promise<Result> {
  const denied = await guard();
  if (denied) return { ok: false, error: denied };
  if (!uuid.safeParse(teamId).success || !uuid.safeParse(userId).success) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { error } = inTeam
    ? await supabase.from("crm_team_members").upsert({ team_id: teamId, user_id: userId }, { onConflict: "team_id,user_id", ignoreDuplicates: true })
    : await supabase.from("crm_team_members").delete().eq("team_id", teamId).eq("user_id", userId);
  if (error) return { ok: false, error: "No se pudo guardar el cambio." };
  return { ok: true };
}

/** Región del vendedor (equipo Vendedores). */
export async function setRegion(userId: string, region: string | null): Promise<Result> {
  const denied = await guard();
  if (denied) return { ok: false, error: denied };
  if (!uuid.safeParse(userId).success || (region && !TEAM_REGIONS.some((r) => r.code === region))) return { ok: false, error: "Datos inválidos." };
  const user = await getCurrentUser();
  const supabase = await createClient();
  const { error } = await supabase.from("crm_sales_team").update({ region, updated_at: new Date().toISOString(), updated_by: user.id }).eq("user_id", userId);
  if (error) return { ok: false, error: "No se pudo guardar la región." };
  return { ok: true };
}
