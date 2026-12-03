import { createClient } from "@/lib/supabase/server";
import { isTaskKind, taskDoc, type AgendaItem } from "./agenda";

const ACTIVE_LEAD = ["por_contactar", "contactado_sin_respuesta", "contactado_con_respuesta", "calificado"];
const ACTIVE_DEAL = ["cotizacion_solicitada", "cotizacion_enviada", "en_negociacion", "en_pausa"];

/**
 * Todo lo que hay que atender: actividades abiertas + leads y deals activos que solo tienen
 * «Próximo seguimiento» sin actividad agendada (se muestran para que el vendedor agende una).
 * RLS decide qué ve cada quien. `owner` filtra por vendedor.
 */
export async function loadAgenda(owner: string | null, today: string): Promise<{ items: AgendaItem[]; doneToday: AgendaItem[] }> {
  const supabase = await createClient();
  const sel = "id, lead_id, deal_id, kind, title, due_date, due_time, notes, owner_id, done_at, ref_type, ref_id, ref_label, auto_key, lead:leads(id, name, stage, owner_id), deal:deals(id, name, stage, owner_id)";
  let open = supabase.from("crm_tasks").select(sel).is("done_at", null).order("due_date").limit(1000);
  let done = supabase.from("crm_tasks").select(sel).gte("done_at", `${today}T00:00:00-06:00`).order("done_at", { ascending: false }).limit(100);
  let leads = supabase.from("leads").select("id, name, stage, owner_id, next_follow_up").in("stage", ACTIVE_LEAD).not("next_follow_up", "is", null).limit(2000);
  let deals = supabase.from("deals").select("id, name, stage, owner_id, next_follow_up").in("stage", ACTIVE_DEAL).not("next_follow_up", "is", null).limit(2000);
  if (owner) {
    open = open.eq("owner_id", owner);
    done = done.eq("owner_id", owner);
    leads = leads.eq("owner_id", owner);
    deals = deals.eq("owner_id", owner);
  }
  const [o, d, l, dl] = await Promise.all([open, done, leads, deals]);

  type T = {
    id: string; lead_id: string | null; deal_id: string | null; kind: string; title: string; due_date: string; due_time: string | null;
    notes: string | null; owner_id: string | null; done_at: string | null;
    ref_type: string | null; ref_id: string | null; ref_label: string | null; auto_key: string | null;
    lead: { id: string; name: string; stage: string } | null; deal: { id: string; name: string; stage: string } | null;
  };
  const toItem = (t: T): AgendaItem => {
    const rec = t.deal ?? t.lead;
    return {
      id: t.id, source: "task", kind: isTaskKind(t.kind) ? t.kind : "tarea", title: t.title, due_date: t.due_date,
      due_time: t.due_time ? t.due_time.slice(0, 5) : null, notes: t.notes, owner_id: t.owner_id, done_at: t.done_at,
      record: { kind: t.deal_id ? "deal" : "lead", id: rec?.id ?? t.deal_id ?? t.lead_id ?? "", name: rec?.name ?? "Registro", stage: rec?.stage ?? "" },
      doc: taskDoc(t.ref_type, t.ref_id, t.ref_label),
      auto: Boolean(t.auto_key),
    };
  };
  const tasks = ((o.data ?? []) as unknown as T[]).map(toItem);
  const withTask = new Set(tasks.map((t) => `${t.record.kind}:${t.record.id}`));
  type R = { id: string; name: string; stage: string; owner_id: string | null; next_follow_up: string };
  const followups = [
    ...((l.data ?? []) as R[]).map((r) => ({ r, kind: "lead" as const })),
    ...((dl.data ?? []) as R[]).map((r) => ({ r, kind: "deal" as const })),
  ]
    .filter(({ r, kind }) => !withTask.has(`${kind}:${r.id}`))
    .map(({ r, kind }): AgendaItem => ({
      id: `fu:${kind}:${r.id}`, source: "followup", kind: "seguimiento", title: "Seguimiento", due_date: r.next_follow_up,
      due_time: null, notes: null, owner_id: r.owner_id, done_at: null, record: { kind, id: r.id, name: r.name, stage: r.stage },
    }));
  return { items: [...tasks, ...followups], doneToday: ((d.data ?? []) as unknown as T[]).map(toItem) };
}
