"use server";

import { createClient } from "@/lib/supabase/server";

export type GoalResult = { ok: true; copied?: number } | { ok: false; error: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

function friendly(e: { code?: string }): string {
  if (e.code === "42501") return "Solo gerencia, dirección y admin capturan metas.";
  if (e.code === "22023") return "Revisa el valor: debe ser un número positivo.";
  return "No se pudo guardar. Intenta de nuevo.";
}
const num = (v: number | null, int: boolean) => (v === null ? null : int ? Math.round(v) : Math.round(v * 100) / 100);

/** Guarda la meta de un vendedor en un mes (null = sin meta en ese dato). */
export async function saveGoal(ownerId: string, month: string, v: { sold_mxn: number | null; quotes_sent: number | null; leads_attended: number | null }): Promise<GoalResult> {
  if (!UUID.test(ownerId) || !MONTH.test(month)) return { ok: false, error: "Datos no válidos." };
  const vals = [v.sold_mxn, v.quotes_sent, v.leads_attended];
  if (vals.some((x) => x !== null && (typeof x !== "number" || !Number.isFinite(x) || x < 0))) return { ok: false, error: "Revisa el valor: debe ser un número positivo." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("crm_goal_save", {
    p_owner: ownerId,
    p_month: `${month}-01`,
    p_sold: num(v.sold_mxn, false),
    p_quotes: num(v.quotes_sent, true),
    p_leads: num(v.leads_attended, true),
  });
  return error ? { ok: false, error: friendly(error) } : { ok: true };
}

/** Copia las metas del mes anterior a quien aún no tiene meta este mes. */
export async function copyGoals(fromMonth: string, toMonth: string): Promise<GoalResult> {
  if (!MONTH.test(fromMonth) || !MONTH.test(toMonth)) return { ok: false, error: "Mes no válido." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("crm_goal_copy", { p_from: `${fromMonth}-01`, p_to: `${toMonth}-01` });
  return error ? { ok: false, error: friendly(error) } : { ok: true, copied: Number(data ?? 0) };
}
