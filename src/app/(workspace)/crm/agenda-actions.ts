"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { accentOr, cleanSearchTerm } from "@/lib/search";
import { isTaskKind, taskDoc, type AgendaItem } from "@/lib/crm/agenda";

/** Agenda: actividades agendadas por lead o deal (tabla crm_tasks; RLS = permisos del registro). */
type Result<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };
const uuid = z.uuid();
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;

const TASK_SELECT = "id, lead_id, deal_id, kind, title, due_date, due_time, notes, owner_id, done_at, ref_type, ref_id, ref_label, auto_key, lead:leads(id, name, stage), deal:deals(id, name, stage)";

type TaskRow = {
  id: string;
  lead_id: string | null;
  deal_id: string | null;
  kind: string;
  title: string;
  due_date: string;
  due_time: string | null;
  notes: string | null;
  owner_id: string | null;
  done_at: string | null;
  ref_type: string | null;
  ref_id: string | null;
  ref_label: string | null;
  auto_key: string | null;
  lead: { id: string; name: string; stage: string } | null;
  deal: { id: string; name: string; stage: string } | null;
};

function toItem(t: TaskRow): AgendaItem {
  const rec = t.deal ?? t.lead;
  return {
    id: t.id,
    source: "task",
    kind: isTaskKind(t.kind) ? t.kind : "tarea",
    title: t.title,
    due_date: t.due_date,
    due_time: t.due_time ? t.due_time.slice(0, 5) : null,
    notes: t.notes,
    owner_id: t.owner_id,
    done_at: t.done_at,
    record: { kind: t.deal_id ? "deal" : "lead", id: rec?.id ?? (t.deal_id ?? t.lead_id ?? ""), name: rec?.name ?? "Registro", stage: rec?.stage ?? "" },
    doc: taskDoc(t.ref_type, t.ref_id, t.ref_label),
    auto: Boolean(t.auto_key),
  };
}

/** Actividades de un lead o deal (abiertas primero). */
export async function listRecordTasks(kind: "lead" | "deal", id: string): Promise<AgendaItem[]> {
  if (!uuid.safeParse(id).success) return [];
  const supabase = await createClient();
  const { data } = await supabase
    .from("crm_tasks")
    .select(TASK_SELECT)
    .eq(kind === "lead" ? "lead_id" : "deal_id", id)
    .order("done_at", { ascending: false, nullsFirst: true })
    .order("due_date")
    .limit(30);
  return ((data ?? []) as unknown as TaskRow[]).map(toItem);
}

const DOC_TYPES = ["cotizacion", "pedido", "remision"] as const;

/**
 * Actividades de un documento del ERP (cotización, pedido o remisión) y cuántas más tiene
 * abiertas su deal. Se agendan en el deal: el documento solo las etiqueta (Paso 6).
 */
export async function listDocTasks(dealId: string, refType: (typeof DOC_TYPES)[number], refId: string): Promise<{ items: AgendaItem[]; otherOpen: number }> {
  if (!uuid.safeParse(dealId).success || !uuid.safeParse(refId).success || !DOC_TYPES.includes(refType)) return { items: [], otherOpen: 0 };
  const supabase = await createClient();
  const [mine, others] = await Promise.all([
    supabase
      .from("crm_tasks")
      .select(TASK_SELECT)
      .eq("deal_id", dealId)
      .eq("ref_id", refId)
      .order("done_at", { ascending: false, nullsFirst: true })
      .order("due_date")
      .limit(30),
    supabase.from("crm_tasks").select("id", { count: "exact", head: true }).eq("deal_id", dealId).is("done_at", null).or(`ref_id.is.null,ref_id.neq.${refId}`),
  ]);
  return { items: ((mine.data ?? []) as unknown as TaskRow[]).map(toItem), otherOpen: others.count ?? 0 };
}

const taskInput = z.object({
  recordKind: z.enum(["lead", "deal"]),
  recordId: z.uuid(),
  kind: z.string().refine(isTaskKind, "Tipo inválido."),
  title: z.string().trim().min(1, "Escribe qué hay que hacer.").max(160),
  dueDate: z.string().regex(DATE, "Elige la fecha."),
  dueTime: z.string().regex(TIME).nullable().optional(),
  notes: z.string().trim().max(2000).optional(),
  /** Documento del ERP del mismo deal (la base valida que sea suyo). */
  ref: z.object({ type: z.enum(DOC_TYPES), id: z.uuid() }).nullable().optional(),
});

export async function createTask(input: z.input<typeof taskInput>): Promise<Result<AgendaItem>> {
  const p = taskInput.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Datos inválidos." };
  const v = p.data;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("crm_tasks")
    .insert({
      [v.recordKind === "lead" ? "lead_id" : "deal_id"]: v.recordId,
      kind: v.kind,
      title: v.title,
      due_date: v.dueDate,
      due_time: v.dueTime || null,
      notes: v.notes || null,
      ...(v.ref && v.recordKind === "deal" ? { ref_type: v.ref.type, ref_id: v.ref.id } : {}),
    })
    .select(TASK_SELECT)
    .single();
  if (error)
    return {
      ok: false,
      error: error.code === "42501" ? "No puedes agendar en este registro." : error.message?.includes("no pertenece") ? "Ese documento no es de este deal." : "No se pudo agendar.",
    };
  return { ok: true, data: toItem(data as unknown as TaskRow) };
}

export async function completeTask(id: string, notes?: string): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Actividad inválida." };
  const supabase = await createClient();
  const patch: Record<string, unknown> = { done_at: new Date().toISOString() };
  if (notes?.trim()) patch.notes = notes.trim().slice(0, 2000);
  const { data, error } = await supabase.from("crm_tasks").update(patch).eq("id", id).is("done_at", null).select("id").maybeSingle();
  if (error || !data) return { ok: false, error: "No se pudo marcar como hecha." };
  return { ok: true };
}

export async function reopenTask(id: string): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Actividad inválida." };
  const supabase = await createClient();
  const { error } = await supabase.from("crm_tasks").update({ done_at: null }).eq("id", id);
  if (error) return { ok: false, error: "No se pudo reabrir." };
  return { ok: true };
}

export async function rescheduleTask(id: string, dueDate: string, dueTime?: string | null): Promise<Result> {
  if (!uuid.safeParse(id).success || !DATE.test(dueDate) || (dueTime && !TIME.test(dueTime))) return { ok: false, error: "Fecha inválida." };
  const supabase = await createClient();
  const patch: Record<string, unknown> = { due_date: dueDate };
  if (dueTime !== undefined) patch.due_time = dueTime || null;
  const { error } = await supabase.from("crm_tasks").update(patch).eq("id", id);
  if (error) return { ok: false, error: "No se pudo reprogramar." };
  return { ok: true };
}

export async function deleteTask(id: string): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Actividad inválida." };
  const supabase = await createClient();
  const { error } = await supabase.from("crm_tasks").delete().eq("id", id);
  if (error) return { ok: false, error: "No se pudo borrar." };
  return { ok: true };
}

export type AgendaRecordHit = { kind: "lead" | "deal"; id: string; name: string; stage: string };

/** Buscar un lead o deal activo para agendar desde un hueco del calendario (RLS: solo los que ve quien busca). */
export async function searchAgendaRecords(q: string): Promise<AgendaRecordHit[]> {
  const term = cleanSearchTerm(q);
  if (term.length < 2) return [];
  const supabase = await createClient();
  const [leads, deals] = await Promise.all([
    supabase
      .from("leads")
      .select("id, name, stage")
      .in("stage", ["por_contactar", "contactado_sin_respuesta", "contactado_con_respuesta", "calificado"])
      .or(accentOr(["name"], term))
      .order("updated_at", { ascending: false })
      .limit(6),
    supabase
      .from("deals")
      .select("id, name, stage")
      .in("stage", ["cotizacion_solicitada", "cotizacion_enviada", "en_negociacion", "en_pausa", "ganada"])
      .or(accentOr(["name"], term))
      .order("updated_at", { ascending: false })
      .limit(8),
  ]);
  return [
    ...((deals.data ?? []) as { id: string; name: string; stage: string }[]).map((r) => ({ kind: "deal" as const, ...r })),
    ...((leads.data ?? []) as { id: string; name: string; stage: string }[]).map((r) => ({ kind: "lead" as const, ...r })),
  ];
}
