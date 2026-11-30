"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { ruleSchema, type Rule } from "@/lib/crm/automations";

export type AutomationResult = { ok: true; message?: string } | { ok: false; error: string };

const PATH = "/admin/automatizaciones";

async function allowed() {
  const user = await getCurrentUser();
  return user.permissions.has("crm.config.manage");
}

export async function saveRule(input: Rule): Promise<AutomationResult> {
  if (!(await allowed())) return { ok: false, error: "Solo administración y gerencia pueden editar automatizaciones." };
  const parsed = ruleSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa los datos." };
  const { id, ...row } = parsed.data;
  const supabase = await createClient();
  const { error } = id ? await supabase.from("crm_rules").update(row).eq("id", id) : await supabase.from("crm_rules").insert(row);
  if (error) return { ok: false, error: "No se pudo guardar la automatización." };
  revalidatePath(PATH);
  return { ok: true, message: "Automatización guardada." };
}

export async function duplicateRule(id: string): Promise<AutomationResult> {
  if (!(await allowed())) return { ok: false, error: "Sin permiso." };
  const supabase = await createClient();
  const { data } = await supabase.from("crm_rules").select("kind, name, trigger_type, trigger_config, conditions, actions").eq("id", id).maybeSingle();
  if (!data) return { ok: false, error: "No se encontró la automatización." };
  const { error } = await supabase.from("crm_rules").insert({ ...data, name: `${data.name} (copia)`.slice(0, 120), is_active: false });
  if (error) return { ok: false, error: "No se pudo duplicar." };
  revalidatePath(PATH);
  return { ok: true, message: "Copia creada (inactiva)." };
}

export async function toggleRule(id: string, isActive: boolean): Promise<AutomationResult> {
  if (!(await allowed())) return { ok: false, error: "Sin permiso." };
  const supabase = await createClient();
  const { error } = await supabase.from("crm_rules").update({ is_active: isActive }).eq("id", id);
  if (error) return { ok: false, error: "No se pudo cambiar." };
  revalidatePath(PATH);
  return { ok: true, message: isActive ? "Automatización activada." : "Automatización desactivada." };
}

export async function deleteRule(id: string): Promise<AutomationResult> {
  if (!(await allowed())) return { ok: false, error: "Sin permiso." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("crm_rules").delete().eq("id", id).eq("is_system", false).select("id");
  if (error || !data?.length) return { ok: false, error: "Las reglas de la propuesta no se borran; puedes desactivarlas." };
  revalidatePath(PATH);
  return { ok: true, message: "Automatización eliminada." };
}

export async function runRuleNow(id?: string): Promise<AutomationResult> {
  if (!(await allowed())) return { ok: false, error: "Sin permiso." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("crm_run_automation_now", { p_id: id ?? null });
  if (error) return { ok: false, error: "No se pudo ejecutar." };
  const n = Number((data as { afectados?: number } | null)?.afectados ?? 0);
  revalidatePath(PATH);
  for (const p of ["/crm/leads", "/crm/deals", "/crm/seguimiento"]) revalidatePath(p);
  return { ok: true, message: n ? `Listo: ${n} registro${n === 1 ? "" : "s"} actualizado${n === 1 ? "" : "s"}.` : "Listo: ningún registro cumple las condiciones ahora." };
}
