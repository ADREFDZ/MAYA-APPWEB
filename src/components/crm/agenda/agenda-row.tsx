"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { cn, useToast } from "@/components/ui";
import { Avatar } from "@/components/ui/display";
import { stageOf } from "@/lib/crm/config";
import { relativeDue, type AgendaItem } from "@/lib/crm/agenda";
import { completeTask, deleteTask, rescheduleTask } from "@/app/(workspace)/crm/agenda-actions";
import { DocChip, TaskIcon, quickDates } from "./task-parts";

/** Una actividad de la agenda: completar, reprogramar o borrar. */
export function AgendaRow({
  item,
  today,
  ownerName,
  showRecord = true,
  onDone,
  onChanged,
  onSchedule,
}: {
  item: AgendaItem;
  today: string;
  ownerName?: string | null;
  showRecord?: boolean;
  /** Se llamó «Hecho»: la vista ofrece agendar el siguiente paso. */
  onDone?: (item: AgendaItem) => void;
  onChanged?: (item: AgendaItem | null) => void;
  /** Solo para «Seguimiento» sin actividad: abrir el agendador. */
  onSchedule?: (item: AgendaItem) => void;
}) {
  const toast = useToast();
  const [pending, start] = useTransition();
  const [menu, setMenu] = useState(false);
  const overdue = !item.done_at && item.due_date < today;
  const isToday = item.due_date === today;
  const stage = stageOf(item.record.kind, item.record.stage);
  const href = item.record.kind === "deal" ? `/crm/deals?deal=${item.record.id}` : `/crm/leads?lead=${item.record.id}`;

  const done = () =>
    start(async () => {
      const r = await completeTask(item.id);
      if (!r.ok) return void toast.error(r.error);
      onChanged?.({ ...item, done_at: new Date().toISOString() });
      onDone?.(item);
    });
  const move = (date: string) =>
    start(async () => {
      setMenu(false);
      const r = await rescheduleTask(item.id, date);
      if (!r.ok) return void toast.error(r.error);
      onChanged?.({ ...item, due_date: date });
    });
  const remove = () =>
    start(async () => {
      setMenu(false);
      const r = await deleteTask(item.id);
      if (!r.ok) return void toast.error(r.error);
      onChanged?.(null);
    });

  return (
    <div className={cn("group/ag relative flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-(--surface-canvas)", pending && "opacity-60", item.done_at && "opacity-60")}>
      {item.source === "task" ? (
        <button
          type="button"
          onClick={done}
          disabled={pending || Boolean(item.done_at)}
          aria-label={item.done_at ? "Hecha" : `Marcar «${item.title}» como hecha`}
          title={item.done_at ? "Hecha" : "Marcar como hecha"}
          className={cn(
            "flex size-5 shrink-0 items-center justify-center rounded-full border-2 transition-all",
            item.done_at ? "border-ok bg-ok text-white" : overdue ? "border-danger/60 hover:bg-danger/10" : "border-(--border-card) hover:border-ok hover:bg-ok/10",
          )}
        >
          {item.done_at && (
            <svg viewBox="0 0 20 20" className="size-3" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden>
              <path d="m5 10 3.5 3.5L15 7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </button>
      ) : (
        <span className="size-5 shrink-0" />
      )}
      <TaskIcon kind={item.kind} />
      <div className="min-w-0 flex-1">
        <p className={cn("truncate text-[13px] font-medium text-(--ink)", item.done_at && "line-through")}>{item.source === "followup" ? "Sin actividad agendada" : item.title}</p>
        {showRecord ? (
          <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <Link href={href} className="flex min-w-0 items-center gap-1.5 text-[11px] text-(--ink-muted) hover:text-(--ink)">
              <span className="rounded bg-(--surface-subtle) px-1 py-px text-[10px] font-medium uppercase">{item.record.kind === "deal" ? "Deal" : "Lead"}</span>
              <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: stage?.color }} />
              <span className="truncate">{item.record.name}</span>
            </Link>
            {item.doc && <DocChip doc={item.doc} auto={item.auto} />}
          </span>
        ) : (
          (item.doc || item.notes) && (
            <span className="mt-0.5 flex min-w-0 items-center gap-2">
              {item.doc && <DocChip doc={item.doc} auto={item.auto} className="shrink-0" />}
              {item.notes && <span className="truncate text-[11px] text-(--ink-muted)">{item.notes}</span>}
            </span>
          )
        )}
      </div>
      {ownerName !== undefined && (
        <span title={ownerName ?? "Sin asignar"} className="hidden shrink-0 sm:block">
          <Avatar name={ownerName ?? "?"} size={22} />
        </span>
      )}
      <span
        className={cn(
          "w-24 shrink-0 text-right text-xs tabular-nums",
          item.done_at ? "text-(--ink-muted)" : overdue ? "font-medium text-danger" : isToday ? "font-medium text-ok" : "text-(--ink-muted)",
        )}
      >
        {relativeDue(item.due_date, today)}
        {item.due_time && <span className="block text-[11px]">{item.due_time}</span>}
      </span>
      {item.source === "followup" ? (
        <button type="button" onClick={() => onSchedule?.(item)} className="shrink-0 rounded-full bg-(--maya-neutral-black) px-3 py-1 text-xs font-medium !text-white hover:opacity-90">
          Agendar
        </button>
      ) : !item.done_at ? (
        <span className="relative shrink-0">
          <button
            type="button"
            aria-label="Más opciones"
            onClick={() => setMenu((m) => !m)}
            className="flex size-7 items-center justify-center rounded-full text-(--ink-muted) opacity-60 transition-opacity hover:bg-(--surface-subtle) hover:text-(--ink) group-hover/ag:opacity-100"
          >
            ⋯
          </button>
          {menu && (
            <span
              className="absolute right-0 top-8 z-30 w-48 rounded-xl border border-(--border-card) bg-white p-1.5 shadow-(--shadow-card)"
              style={{ animation: "maya-fade-up 140ms ease-out" }}
              onMouseLeave={() => setMenu(false)}
            >
              <span className="block px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-(--ink-muted)">Reprogramar</span>
              {quickDates(today).map((q) => (
                <button key={q.label} type="button" onClick={() => move(q.value)} className="block w-full rounded-lg px-2 py-1.5 text-left text-xs hover:bg-(--surface-subtle)">
                  {q.label}
                </button>
              ))}
              <label className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-(--surface-subtle)">
                Otra fecha
                <input type="date" min={today} className="ml-auto w-28 bg-transparent text-xs" onChange={(e) => e.target.value && move(e.target.value)} />
              </label>
              <span className="my-1 block h-px bg-(--border-card)" />
              <button type="button" onClick={remove} className="block w-full rounded-lg px-2 py-1.5 text-left text-xs text-danger hover:bg-danger/5">
                Borrar actividad
              </button>
            </span>
          )}
        </span>
      ) : (
        <span className="size-7 shrink-0" />
      )}
    </div>
  );
}
