"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { friendlyDbError } from "@/lib/erp/inventory";
import { TASK_DOC_TYPES, TASK_KINDS, taskHref, todayMx, type PendingItem, type TaskDocType } from "@/lib/tasks";

/** Mis pendientes (ADR-119). Reglas y permisos en la base (tasks_*); la Agenda del CRM se lee de crm_tasks. */

type Result<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };
const uuid = z.uuid();
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;

const TASK_SELECT = "id, kind, title, notes, due_date, due_time, status, doc_type, doc_id, doc_label, assignee_id, created_by, done_at, done_note, task_followers(user_id)";
type TaskRow = {
  id: string; kind: string; title: string; notes: string | null; due_date: string; due_time: string | null; status: PendingItem["status"];
  doc_type: TaskDocType; doc_id: string; doc_label: string; assignee_id: string; created_by: string | null; done_at: string | null; done_note: string | null;
  task_followers: { user_id: string }[] | null;
};
const fromTask = (t: TaskRow): PendingItem => ({
  id: t.id, source: "task", kind: t.kind, title: t.title, notes: t.notes, due_date: t.due_date, due_time: t.due_time?.slice(0, 5) ?? null,
  status: t.status, doc_label: t.doc_label, href: taskHref(t.doc_type, t.doc_id, t.id), assignee_id: t.assignee_id, created_by: t.created_by,
  followers: (t.task_followers ?? []).map((f) => f.user_id), done_at: t.done_at, done_note: t.done_note,
});

const CRM_SELECT = "id, kind, title, notes, due_date, due_time, owner_id, created_by, done_at, lead:leads(id, name), deal:deals(id, name)";
type CrmRow = {
  id: string; kind: string; title: string; notes: string | null; due_date: string; due_time: string | null; owner_id: string | null; created_by: string | null;
  done_at: string | null; lead: { id: string; name: string } | null; deal: { id: string; name: string } | null;
};
const fromCrm = (t: CrmRow): PendingItem => ({
  id: t.id, source: "crm", kind: t.kind, title: t.title, notes: t.notes, due_date: t.due_date, due_time: t.due_time?.slice(0, 5) ?? null,
  status: t.done_at ? "hecha" : "abierta",
  doc_label: t.deal ? `Deal · ${t.deal.name}` : t.lead ? `Lead · ${t.lead.name}` : "Agenda del CRM",
  href: t.deal ? `/crm/deals?deal=${t.deal.id}` : t.lead ? `/crm/leads?lead=${t.lead.id}` : "/crm/seguimiento",
  assignee_id: t.owner_id, created_by: t.created_by, followers: [], done_at: t.done_at, done_note: null,
});

/** Los pendientes de la persona: abiertos (suyos, que creó o que sigue) y los hechos de los últimos 30 días. */
export async function loadPending(): Promise<{ userId: string; items: PendingItem[]; seesAll: boolean }> {
  const user = await getCurrentUser();
  const supabase = await createClient();
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const me = user.id;
  const [open, done, crmOpen, crmDone] = await Promise.all([
    supabase.from("tasks").select(TASK_SELECT).eq("status", "abierta").order("due_date").limit(1000),
    supabase.from("tasks").select(TASK_SELECT).eq("status", "hecha").gte("done_at", since).or(`assignee_id.eq.${me},created_by.eq.${me}`).order("done_at", { ascending: false }).limit(200),
    supabase.from("crm_tasks").select(CRM_SELECT).is("done_at", null).or(`owner_id.eq.${me},created_by.eq.${me}`).order("due_date").limit(500),
    supabase.from("crm_tasks").select(CRM_SELECT).gte("done_at", since).eq("done_by", me).order("done_at", { ascending: false }).limit(200),
  ]);
  const items = [
    ...((open.data ?? []) as unknown as TaskRow[]).map(fromTask),
    ...((done.data ?? []) as unknown as TaskRow[]).map(fromTask),
    ...((crmOpen.data ?? []) as unknown as CrmRow[]).map(fromCrm),
    ...((crmDone.data ?? []) as unknown as CrmRow[]).map(fromCrm),
  ];
  return { userId: me, items, seesAll: user.permissions.has("tasks.read_all") };
}

/** Para la barra superior: solo los abiertos asignados a mí, lo más urgente primero. */
export async function loadMyOpen(): Promise<PendingItem[]> {
  const user = await getCurrentUser();
  const supabase = await createClient();
  const [tasks, crm] = await Promise.all([
    supabase.from("tasks").select(TASK_SELECT).eq("status", "abierta").eq("assignee_id", user.id).order("due_date").limit(200),
    supabase.from("crm_tasks").select(CRM_SELECT).is("done_at", null).eq("owner_id", user.id).order("due_date").limit(200),
  ]);
  return [...((tasks.data ?? []) as unknown as TaskRow[]).map(fromTask), ...((crm.data ?? []) as unknown as CrmRow[]).map(fromCrm)];
}

/** Pendientes de un documento (abiertos primero). La base solo da los que la persona puede ver. */
export async function listDocTasks(docType: TaskDocType, docId: string): Promise<PendingItem[]> {
  if (!TASK_DOC_TYPES.includes(docType) || !uuid.safeParse(docId).success) return [];
  const supabase = await createClient();
  const { data } = await supabase.from("tasks").select(TASK_SELECT).eq("doc_type", docType).eq("doc_id", docId).order("created_at", { ascending: false }).limit(60);
  return ((data ?? []) as unknown as TaskRow[]).map(fromTask);
}

const createSchema = z.object({
  kind: z.enum(TASK_KINDS as [string, ...string[]]),
  title: z.string().trim().min(1, "Escribe qué hay que hacer.").max(160),
  notes: z.string().trim().max(2000).optional(),
  due_date: z.string().regex(DATE, "Elige la fecha."),
  due_time: z.string().regex(TIME).nullable().optional(),
  assignee_id: z.uuid("Elige a quién se le asigna."),
  doc_type: z.enum(TASK_DOC_TYPES as [string, ...string[]]),
  doc_id: z.uuid(),
  followers: z.array(z.uuid()).max(10, "Máximo 10 seguidores.").default([]),
});

export async function createTask(values: z.input<typeof createSchema>): Promise<Result<{ id: string }>> {
  const p = createSchema.safeParse(values);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Datos inválidos." };
  if (p.data.due_date < todayMx()) return { ok: false, error: "La fecha no puede ser pasada." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("tasks_create", { p: { ...p.data, due_time: p.data.due_time || null, notes: p.data.notes || null } });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo asignar el pendiente.") };
  return { ok: true, data: { id: data as string } };
}

async function run(fn: string, args: Record<string, unknown>, fallback: string): Promise<Result> {
  const supabase = await createClient();
  const { error } = await supabase.rpc(fn, args);
  return error ? { ok: false, error: friendlyDbError(error, fallback) } : { ok: true };
}

export async function completeTask(id: string, note?: string): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Pendiente inválido." };
  return run("tasks_complete", { p_id: id, p_note: (note ?? "").trim().slice(0, 1000) || null }, "No se pudo marcar como hecho.");
}

export async function reopenTask(id: string): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Pendiente inválido." };
  return run("tasks_reopen", { p_id: id }, "No se pudo reabrir.");
}

export async function postponeTask(id: string, date: string, time?: string | null): Promise<Result> {
  if (!uuid.safeParse(id).success || !DATE.test(date) || (time && !TIME.test(time))) return { ok: false, error: "Elige una fecha válida." };
  if (date < todayMx()) return { ok: false, error: "Elige una fecha de hoy en adelante." };
  return run("tasks_postpone", { p_id: id, p_date: date, p_time: time || null }, "No se pudo posponer.");
}

export async function cancelTask(id: string, reason?: string): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Pendiente inválido." };
  return run("tasks_cancel", { p_id: id, p_reason: (reason ?? "").trim().slice(0, 1000) || null }, "No se pudo cancelar.");
}

/** Personas activas para asignar y seguir. */
export async function listPeople(): Promise<{ id: string; name: string }[]> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("crm_people");
  return ((data ?? []) as { id: string; name: string }[]).map((p) => ({ id: p.id, name: p.name }));
}
