"use client";

import Link from "next/link";
import { useTransition } from "react";
import { MenuItem, MenuLabel, MenuSeparator, Popover, cn, useToast } from "@/components/ui";
import { Avatar } from "@/components/ui/display";
import { stageOf } from "@/lib/crm/config";
import { relativeDue, type AgendaItem } from "@/lib/crm/agenda";
import { completeTask, deleteTask, rescheduleTask } from "@/app/(workspace)/crm/agenda-actions";
import { DocChip, TaskIcon, quickDates } from "./task-parts";
import { useTr } from "@/lib/i18n/client";
import { CRM_AGENDA } from "@/lib/i18n/phrases/crm-agenda";
import { useTrLoose } from "@/lib/i18n/client";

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
  const tl = useTrLoose(CRM_AGENDA);
  const tr = useTr(CRM_AGENDA);
  const toast = useToast();
  const [pending, start] = useTransition();
  const overdue = !item.done_at && item.due_date < today;
  const isToday = item.due_date === today;
  const dueTone = item.done_at ? "text-(--ink-muted)" : overdue ? "font-medium text-danger" : isToday ? "font-medium text-ok" : "text-(--ink-muted)";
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
      const r = await rescheduleTask(item.id, date);
      if (!r.ok) return void toast.error(r.error);
      onChanged?.({ ...item, due_date: date });
    });
  const remove = () =>
    start(async () => {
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
          aria-label={item.done_at ? tr("Hecha") : tr("Marcar «{name}» como hecha", { name: item.title })}
          title={item.done_at ? tr("Hecha") : tr("Marcar como hecha")}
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
        <p className={cn("text-table font-medium text-(--ink) sm:truncate", item.done_at && "line-through")}>{item.source === "followup" ? tr("Sin actividad agendada") : item.title}</p>
        {/* En celular la fecha va debajo del título para que el título se lea completo. */}
        <p className={cn("mt-0.5 text-xs tabular-nums sm:hidden", dueTone)}>
          {relativeDue(item.due_date, today)}
          {item.due_time && ` · ${item.due_time}`}
        </p>
        {showRecord ? (
          <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <Link href={href} className="flex min-w-0 items-center gap-1.5 text-xs text-(--ink-muted) hover:text-(--ink)">
              <span className="rounded bg-(--surface-subtle) px-1 py-px text-xs font-medium uppercase">{item.record.kind === "deal" ? "Deal" : "Lead"}</span>
              <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: stage?.color }} />
              <span className="truncate">{item.record.name}</span>
            </Link>
            {item.doc && <DocChip doc={item.doc} auto={item.auto} />}
          </span>
        ) : (
          (item.doc || item.notes) && (
            <span className="mt-0.5 flex min-w-0 items-center gap-2">
              {item.doc && <DocChip doc={item.doc} auto={item.auto} className="shrink-0" />}
              {item.notes && <span className="truncate text-xs text-(--ink-muted)">{item.notes}</span>}
            </span>
          )
        )}
      </div>
      {ownerName !== undefined && (
        <span title={ownerName ?? tr("Sin asignar")} className="hidden shrink-0 sm:block">
          <Avatar name={ownerName ?? "?"} size={22} />
        </span>
      )}
      <span className={cn("hidden w-24 shrink-0 text-right text-xs tabular-nums sm:block", dueTone)}>
        {relativeDue(item.due_date, today)}
        {item.due_time && <span className="block text-xs">{item.due_time}</span>}
      </span>
      {item.source === "followup" ? (
        <button type="button" onClick={() => onSchedule?.(item)} className="shrink-0 rounded-full bg-(--maya-neutral-black) px-3 py-1 text-xs font-medium !text-white hover:opacity-90">
          {tr("Agendar")}
        </button>
      ) : !item.done_at ? (
        <span className="shrink-0" onClick={(e) => e.stopPropagation()}>
          <Popover
            label={tr("Más opciones")}
            align="right"
            trigger={(open) => (
              <span
                className={cn(
                  "flex size-7 items-center justify-center rounded-full text-(--ink-muted) transition-opacity hover:bg-(--surface-subtle) hover:text-(--ink) group-hover/ag:opacity-100",
                  open ? "bg-(--surface-subtle) opacity-100" : "opacity-60",
                )}
              >
                ⋯
              </span>
            )}
          >
            {(close) => (
              <div className="w-52">
                <MenuLabel>{tr("Reprogramar")}</MenuLabel>
                {quickDates(today).map((q) => (
                  <MenuItem key={q.label} onClick={() => move(q.value)} hint={q.value === item.due_date ? "actual" : undefined}>
                    {tl(q.label)}
                  </MenuItem>
                ))}
                <label className="flex items-center gap-2 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium text-(--ink) hover:bg-(--surface-subtle)">
                  {tr("Otra fecha")}
                  <input
                    type="date"
                    min={today}
                    className="ml-auto w-32 bg-transparent text-xs"
                    onChange={(e) => {
                      if (!e.target.value) return;
                      move(e.target.value);
                      close();
                    }}
                  />
                </label>
                <MenuSeparator />
                <MenuItem tone="danger" onClick={remove}>
                  {tr("Borrar actividad")}
                </MenuItem>
              </div>
            )}
          </Popover>
        </span>
      ) : (
        <span className="size-7 shrink-0" />
      )}
    </div>
  );
}
