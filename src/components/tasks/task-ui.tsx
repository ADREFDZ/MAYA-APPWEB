"use client";

import { useEffect, useState, useTransition } from "react";
import { Badge, Button, Combobox, Dialog, Field, Input, MultiSelect, Select, Textarea, useToast } from "@/components/ui";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { TASKS } from "@/lib/i18n/phrases/tasks";
import { TASK_KINDS, TASK_KIND_LABEL, daysFrom, todayMx, type PendingItem, type TaskDocType } from "@/lib/tasks";
import { completeTask, createTask, listPeople, postponeTask } from "@/app/(workspace)/pendientes/actions";

/** Piezas reutilizables de «Mis pendientes» (ADR-119): fecha, alta, posponer y marcar hecho. */

export type Person = { id: string; name: string };

let peopleCache: Promise<Person[]> | null = null;
/** Personas activas (una sola consulta por pestaña del navegador). */
export function usePeople(): Person[] {
  const [people, setPeople] = useState<Person[]>([]);
  useEffect(() => {
    let alive = true;
    (peopleCache ??= listPeople().catch(() => [])).then((p) => alive && setPeople(p));
    return () => {
      alive = false;
    };
  }, []);
  return people;
}

/** Cuándo vence: «Vencido hace 3 días», «Hoy», «Mañana 10:00», «27 oct». */
export function DueBadge({ item, today = todayMx() }: { item: Pick<PendingItem, "due_date" | "due_time" | "status">; today?: string }) {
  const tr = useTr(TASKS);
  const time = item.due_time ? ` ${item.due_time}` : "";
  if (item.status === "hecha") return <Badge tone="ok">{tr("Hecho")}</Badge>;
  if (item.status === "cancelada") return <Badge tone="neutral">{tr("Cancelado")}</Badge>;
  const d = daysFrom(item.due_date, today);
  if (d < 0) return <Badge tone="danger">{d === -1 ? tr("Vencido ayer") : tr("Vencido hace {n} días", { n: -d })}</Badge>;
  if (d === 0) return <Badge tone="warning">{tr("Hoy") + time}</Badge>;
  if (d === 1) return <Badge tone="info">{tr("Mañana") + time}</Badge>;
  const label = new Date(`${item.due_date}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short" }) + time;
  return <Badge tone={d <= 7 ? "info" : "neutral"}>{label}</Badge>;
}

export const kindLabel = (k: string) => TASK_KIND_LABEL[k] ?? "Tarea";

/** Alta de un pendiente en un documento. */
export function TaskComposer({ doc, onClose, onCreated }: { doc: { type: TaskDocType; id: string; label: string }; onClose: () => void; onCreated: (item: PendingItem) => void }) {
  const tr = useTr(TASKS);
  const tl = useTrLoose(TASKS);
  const toast = useToast();
  const people = usePeople();
  const [pending, start] = useTransition();
  const [v, setV] = useState({ kind: "tarea", title: "", assignee: null as string | null, date: todayMx(), time: "", followers: [] as string[], notes: "" });
  const options = people.map((p) => ({ value: p.id, label: p.name }));
  const save = () =>
    start(async () => {
      const r = await createTask({
        kind: v.kind, title: v.title, notes: v.notes, due_date: v.date, due_time: v.time || null, assignee_id: v.assignee ?? "",
        doc_type: doc.type, doc_id: doc.id, followers: v.followers.filter((f) => f !== v.assignee),
      });
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Pendiente asignado"));
      // Se ve al instante; la recarga trae la versión de la base (con su nombre de documento).
      onCreated({
        id: r.data!.id, source: "task", kind: v.kind, title: v.title.trim(), notes: v.notes.trim() || null, due_date: v.date, due_time: v.time || null,
        status: "abierta", doc_label: doc.label, href: "", assignee_id: v.assignee, created_by: null, followers: v.followers.filter((f) => f !== v.assignee),
        done_at: null, done_note: null,
      });
      onClose();
    });
  return (
    <Dialog
      open
      onClose={onClose}
      dismissible={false}
      title={tr("Nuevo pendiente")}
      description={doc.label}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
          <Button disabled={pending || !v.title.trim() || !v.assignee || !v.date} onClick={save}>{pending ? tr("Asignando…") : tr("Asignar")}</Button>
        </div>
      }
    >
      <div className="grid gap-3">
        <div className="grid grid-cols-[150px_minmax(0,1fr)] gap-3">
          <Field label={tr("Tipo")} htmlFor="tk-kind">
            <Select id="tk-kind" value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value })}>
              {TASK_KINDS.map((k) => <option key={k} value={k}>{tl(kindLabel(k))}</option>)}
            </Select>
          </Field>
          <Field label={tr("Qué hay que hacer")} htmlFor="tk-title">
            <Input id="tk-title" autoFocus maxLength={160} value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder={tr("Ej. Pedir el XML de la factura al agente")} />
          </Field>
        </div>
        <Field label={tr("Para")} htmlFor="tk-who">
          <Combobox label={tr("Para")} value={v.assignee} onChange={(x) => setV({ ...v, assignee: x })} options={options} placeholder={tr("¿Quién lo hace?")} searchable />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={tr("Fecha")} htmlFor="tk-date"><Input id="tk-date" type="date" min={todayMx()} value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} /></Field>
          <Field label={tr("Hora (opcional)")} htmlFor="tk-time"><Input id="tk-time" type="time" value={v.time} onChange={(e) => setV({ ...v, time: e.target.value })} /></Field>
        </div>
        <Field label={tr("Seguidores")} htmlFor="tk-fol" hint={tr("Reciben aviso y lo ven en «Los que sigo».")}>
          <MultiSelect label={tr("Seguidores")} values={v.followers} onChange={(x) => setV({ ...v, followers: x.slice(0, 10) })} options={options.filter((o) => o.value !== v.assignee)} placeholder={tr("Nadie más")} />
        </Field>
        <Field label={tr("Nota")} htmlFor="tk-notes">
          <Textarea id="tk-notes" rows={2} maxLength={2000} value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} />
        </Field>
      </div>
    </Dialog>
  );
}

/** Marcar hecho con comentario opcional (queda en la actividad del documento). */
export function CompleteDialog({ item, onClose, onDone }: { item: PendingItem; onClose: () => void; onDone: () => void }) {
  const tr = useTr(TASKS);
  const toast = useToast();
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();
  return (
    <Dialog
      open
      onClose={onClose}
      size="sm"
      title={tr("Marcar hecho")}
      description={item.title}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
          <Button
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await completeTask(item.id, note);
                if (!r.ok) return void toast.error(r.error);
                toast.ok(tr("Pendiente hecho"));
                onDone();
                onClose();
              })
            }
          >
            {tr("Marcar hecho")}
          </Button>
        </div>
      }
    >
      <Field label={tr("Comentario (opcional)")} htmlFor="tk-done"><Textarea id="tk-done" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} autoFocus /></Field>
    </Dialog>
  );
}

/** Posponer: nueva fecha (y hora). Avisa a quien lo asignó. */
export function PostponeDialog({ item, onClose, onDone }: { item: PendingItem; onClose: () => void; onDone: () => void }) {
  const tr = useTr(TASKS);
  const toast = useToast();
  const today = todayMx();
  const [date, setDate] = useState(item.due_date < today ? today : item.due_date);
  const [time, setTime] = useState(item.due_time ?? "");
  const [pending, start] = useTransition();
  return (
    <Dialog
      open
      onClose={onClose}
      size="sm"
      title={tr("Posponer")}
      description={item.title}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
          <Button
            disabled={pending || !date}
            onClick={() =>
              start(async () => {
                const r = await postponeTask(item.id, date, time || null);
                if (!r.ok) return void toast.error(r.error);
                toast.ok(tr("Pendiente pospuesto"));
                onDone();
                onClose();
              })
            }
          >
            {tr("Posponer")}
          </Button>
        </div>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label={tr("Nueva fecha")} htmlFor="tk-pdate"><Input id="tk-pdate" type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label={tr("Hora (opcional)")} htmlFor="tk-ptime"><Input id="tk-ptime" type="time" value={time} onChange={(e) => setTime(e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}
