"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, SearchInput, cn } from "@/components/ui";
import { Dialog } from "@/components/ui/overlay";
import { stageOf } from "@/lib/crm/config";
import { addDays, calendarLanes, taskKind, timeToMinutes, weekStart, type AgendaItem } from "@/lib/crm/agenda";
import { searchAgendaRecords, type AgendaRecordHit } from "@/app/(workspace)/crm/agenda-actions";
import { AgendaRow } from "./agenda-row";
import { DocChip, TaskComposer, TaskIcon } from "./task-parts";
import { useTr } from "@/lib/i18n/client";
import { CRM_AGENDA } from "@/lib/i18n/phrases/crm-agenda";
import { useLocale } from "@/lib/i18n/client";
import { INTL_LOCALE } from "@/lib/i18n";

/**
 * Agenda como calendario (ADR-064): Día, Semana y Mes.
 * - Actividades con hora en su renglón; sin hora (y deals/leads sin actividad) en la franja «Todo el día».
 * - Arrastrar una actividad a otro hueco la reprograma; clic en un hueco libre agenda a esa hora.
 * - Clic en una actividad: marcar hecha, reprogramar o borrar, y abrir su deal/lead.
 */
export type CalendarMode = "dia" | "semana" | "mes";

const START_HOUR = 7;
const END_HOUR = 21;

// Idioma de las fechas: lo fija el calendario al dibujarse (una sola persona por navegador).
let INTL = "es-MX";
const fmt = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(INTL, { ...o, timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
const monthStart = (iso: string) => `${iso.slice(0, 7)}-01`;
const minutes = timeToMinutes;
const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

function nowInMexico(): { date: string; min: number } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return { date: `${g("year")}-${g("month")}-${g("day")}`, min: Number(g("hour")) * 60 + Number(g("minute")) };
}

export function CalendarView({
  mode,
  items,
  today,
  cursor,
  onCursor,
  onMode,
  onMove,
  onChanged,
  onDone,
  onScheduleFollowup,
  onCreated,
  ownerName,
  switcher,
}: {
  mode: CalendarMode;
  items: AgendaItem[];
  today: string;
  cursor: string;
  onCursor: (iso: string) => void;
  onMode: (m: CalendarMode) => void;
  onMove: (item: AgendaItem, date: string, time: string | null) => void;
  onChanged: (id: string, next: AgendaItem | null) => void;
  onDone: (item: AgendaItem) => void;
  onScheduleFollowup: (item: AgendaItem) => void;
  onCreated: (item: AgendaItem) => void;
  ownerName?: (id: string | null) => string | null;
  /** Selector Día · Semana · Mes · Lista, a la derecha de la barra de fechas. */
  switcher?: React.ReactNode;
}) {
  INTL = INTL_LOCALE[useLocale()];
  const tr = useTr(CRM_AGENDA);
  const [open, setOpen] = useState<AgendaItem | null>(null);
  const [slot, setSlot] = useState<{ date: string; time: string | null } | null>(null);

  const days = useMemo(() => {
    if (mode === "dia") return [cursor];
    const start = weekStart(cursor);
    return Array.from({ length: 7 }, (_, i) => addDays(start, i));
  }, [mode, cursor]);

  const step = mode === "dia" ? 1 : mode === "semana" ? 7 : 0;
  const prev = () => onCursor(mode === "mes" ? shiftMonth(cursor, -1) : addDays(cursor, -step));
  const next = () => onCursor(mode === "mes" ? shiftMonth(cursor, 1) : addDays(cursor, step));
  const title =
    mode === "mes"
      ? fmt(monthStart(cursor), { month: "long", year: "numeric" })
      : mode === "dia"
        ? fmt(cursor, { weekday: "long", day: "numeric", month: "long" })
        : `${fmt(days[0], { day: "numeric", month: "short" })} – ${fmt(days[6], { day: "numeric", month: "short", year: "numeric" })}`;
  const overdueBefore = items.filter((i) => i.due_date < today && i.due_date < (mode === "mes" ? monthStart(cursor) : days[0])).length;

  const openSlot = (date: string, time: string | null) => {
    if (date < today) return;
    setSlot({ date, time });
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <NavBtn label={tr("Anterior")} onClick={prev}>‹</NavBtn>
          <NavBtn label={tr("Siguiente")} onClick={next}>›</NavBtn>
        </div>
        <button type="button" onClick={() => onCursor(today)} className="rounded-full border border-(--border-card) bg-white px-3 py-1 text-xs font-medium hover:bg-(--surface-subtle)">
          {tr("Hoy")}
        </button>
        <h2 className="ml-1 text-base font-semibold text-(--ink)">{title.charAt(0).toUpperCase() + title.slice(1)}</h2>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {overdueBefore > 0 && (
            <span className="rounded-full bg-danger/10 px-2.5 py-1 text-xs font-medium text-danger">
              {tr(overdueBefore === 1 ? "{n} vencida antes de esta vista" : "{n} vencidas antes de esta vista", { n: overdueBefore })}
            </span>
          )}
          {switcher}
        </div>
      </div>

      {mode === "mes" ? (
        <MonthGrid items={items} today={today} cursor={cursor} onOpen={setOpen} onFollowup={onScheduleFollowup} onMove={onMove} onDay={(d) => { onCursor(d); onMode("dia"); }} onSlot={openSlot} />
      ) : (
        <TimeGrid days={days} items={items} today={today} onOpen={setOpen} onFollowup={onScheduleFollowup} onMove={onMove} onSlot={openSlot} wide={mode === "dia"} />
      )}

      <Dialog open={open !== null} onClose={() => setOpen(null)} title={open?.title ?? ""} description={open ? `${open.record.kind === "deal" ? "Deal" : "Lead"} · ${open.record.name}` : undefined}>
        {open && (
          <div className="space-y-3">
            <div className="overflow-hidden rounded-xl border border-(--border-card)">
              <AgendaRow
                item={open}
                today={today}
                showRecord={false}
                ownerName={ownerName ? ownerName(open.owner_id) : undefined}
                onChanged={(n) => {
                  onChanged(open.id, n);
                  if (!n || n.done_at) setOpen(null);
                  else setOpen(n);
                }}
                onDone={(it) => {
                  setOpen(null);
                  onDone(it);
                }}
              />
            </div>
            {open.notes && <p className="rounded-lg bg-(--surface-canvas) px-3 py-2 text-xs text-(--ink-muted)">{open.notes}</p>}
            <div className="flex flex-wrap items-center justify-between gap-2">
              {open.doc ? <DocChip doc={open.doc} auto={open.auto} /> : <span />}
              <Link href={open.record.kind === "deal" ? `/crm/deals?deal=${open.record.id}` : `/crm/leads?lead=${open.record.id}`} className="text-xs font-medium text-(--ink) underline">
                Abrir {open.record.kind === "deal" ? "deal" : "lead"}
              </Link>
            </div>
          </div>
        )}
      </Dialog>

      <SlotDialog
        slot={slot}
        today={today}
        onClose={() => setSlot(null)}
        onCreated={(it) => {
          setSlot(null);
          onCreated(it);
        }}
      />
    </div>
  );
}

function shiftMonth(iso: string, n: number): string {
  const [y, m] = iso.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1, 12));
  return d.toISOString().slice(0, 10);
}

function NavBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} className="flex size-8 items-center justify-center rounded-full border border-(--border-card) bg-white text-(--ink) hover:bg-(--surface-subtle)">
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Día y semana: renglones por hora                                    */
/* ------------------------------------------------------------------ */

type Drag = { id: string } | null;

function TimeGrid({
  days,
  items,
  today,
  onOpen,
  onFollowup,
  onMove,
  onSlot,
  wide,
}: {
  days: string[];
  items: AgendaItem[];
  today: string;
  onOpen: (i: AgendaItem) => void;
  onFollowup: (i: AgendaItem) => void;
  onMove: (i: AgendaItem, date: string, time: string | null) => void;
  onSlot: (date: string, time: string | null) => void;
  wide: boolean;
}) {
  const tr = useTr(CRM_AGENDA);
  const [drag, setDrag] = useState<Drag>(null);
  const [over, setOver] = useState<string | null>(null);
  const [now, setNow] = useState(nowInMexico);
  // Día: con scroll propio y encabezado fijo. Semana: una sola cuadrícula de todos los días y horas,
  // sin partes fijas ni scroll interno (se recorre con la página, como el mes).
  const ROW = wide ? 56 : 46;
  const scroller = useRef<HTMLDivElement>(null);
  const hoursRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const t = setInterval(() => setNow(nowInMexico()), 60_000);
    return () => clearInterval(t);
  }, []);
  // Al abrir, se ve desde una hora antes de la actual (o desde las 8:00).
  useEffect(() => {
    const el = scroller.current;
    const hoursEl = hoursRef.current;
    if (!wide || !el || !hoursEl) return;
    const h = Math.max(START_HOUR, Math.min(END_HOUR - 4, Math.floor(nowInMexico().min / 60) - 1));
    el.scrollTop = Math.max(0, (h - START_HOUR) * ROW);
  }, []);

  const hours = Array.from({ length: END_HOUR - START_HOUR }, (_, i) => START_HOUR + i);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const cols = `56px repeat(${days.length}, minmax(${wide ? 0 : 120}px, 1fr))`;

  const drop = (date: string, time: string | null) => {
    const it = drag ? byId.get(drag.id) : null;
    setDrag(null);
    setOver(null);
    if (!it || date < today) return;
    if (it.due_date === date && (it.due_time ?? null) === time) return;
    onMove(it, date, time);
  };
  const dropProps = (key: string, date: string, time: string | null) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!drag || date < today) return;
      e.preventDefault();
      if (over !== key) setOver(key);
    },
    onDragLeave: () => over === key && setOver(null),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      drop(date, time);
    },
  });

  return (
    <div className="overflow-hidden rounded-2xl border border-(--border-card) bg-white">
      {/* Un solo contenedor con scroll: encabezado, «todo el día» y horas quedan alineados. */}
      <div ref={scroller} className={cn(wide ? "max-h-[640px] overflow-auto" : "overflow-x-auto")}>
        <div style={{ minWidth: wide ? undefined : 56 + days.length * 120 }}>
          {/* Encabezado de días */}
          <div className={cn("bg-white", wide && "sticky top-0 z-20")}>
          <div className="grid border-b border-(--border-card) bg-(--surface-canvas)" style={{ gridTemplateColumns: cols }}>
            <div />
            {days.map((d) => (
              <div key={d} className={cn("border-l border-(--border-card) px-2 py-2 text-center", d === today && "bg-ok/5")}>
                <p className={cn("text-[11px] font-medium uppercase tracking-wide", d === today ? "text-ok" : "text-(--ink-muted)")}>{fmt(d, { weekday: "short" })}</p>
                <p className={cn("mx-auto mt-0.5 flex size-7 items-center justify-center rounded-full text-sm font-semibold tabular-nums", d === today ? "bg-ok text-white" : d < today ? "text-(--ink-muted)" : "text-(--ink)")}>
                  {fmt(d, { day: "numeric" })}
                </p>
              </div>
            ))}
          </div>

          {/* Todo el día: sin hora y sin actividad agendada */}
          <div className={cn("grid border-b border-(--border-card)", wide && "max-h-36 overflow-y-auto")} style={{ gridTemplateColumns: cols }}>
            <div className="px-2 py-2 text-right text-[10px] font-medium uppercase leading-tight tracking-wide text-(--ink-muted)">{tr("Sin hora")}</div>
            {days.map((d) => {
              const key = `${d}|all`;
              const list = items.filter((i) => i.due_date === d && !i.due_time);
              return (
                <div
                  key={d}
                  {...dropProps(key, d, null)}
                  onClick={(e) => e.target === e.currentTarget && onSlot(d, null)}
                  className={cn("min-h-12 space-y-1 border-l border-(--border-card) p-1.5", d < today ? "bg-(--surface-canvas)/60" : "cursor-pointer hover:bg-(--surface-canvas)", over === key && "bg-ok/10 ring-2 ring-inset ring-ok/30")}
                >
                  {list.map((i) => (
                    <EventChip key={i.id} item={i} today={today} onOpen={onOpen} onFollowup={onFollowup} onDragStart={() => setDrag({ id: i.id })} onDragEnd={() => { setDrag(null); setOver(null); }} />
                  ))}
                </div>
              );
            })}
          </div>

          </div>

          {/* Horas */}
          <div ref={hoursRef} className="relative">
            <div className="grid" style={{ gridTemplateColumns: cols }}>
              <div>
                {hours.map((h) => (
                  <div key={h} className="relative pr-2 text-right text-[10px] tabular-nums text-(--ink-muted)" style={{ height: ROW }}>
                    <span className="relative -top-1.5">{hhmm(h * 60)}</span>
                  </div>
                ))}
              </div>
              {days.map((d) => {
                const timed = items.filter((i) => i.due_date === d && i.due_time).sort((a, b) => minutes(a.due_time!) - minutes(b.due_time!));
                const lanes = calendarLanes(timed);
                return (
                  <div key={d} className={cn("relative border-l border-(--border-card)", d === today && "bg-ok/[0.03]")}>
                    {hours.map((h) =>
                      [0, 30].map((m) => {
                        const t = hhmm(h * 60 + m);
                        const key = `${d}|${t}`;
                        return (
                          <div
                            key={key}
                            {...dropProps(key, d, t)}
                            onClick={() => onSlot(d, t)}
                            title={d < today ? undefined : tr("Agendar {when}", { when: `${fmt(d, { weekday: "short", day: "numeric" })} ${t}` })}
                            className={cn(
                              "group/slot relative",
                              m === 0 ? "border-t border-(--border-card)" : "border-t border-dashed border-(--border-card)/60",
                              d < today ? "cursor-default" : "cursor-pointer hover:bg-(--surface-canvas)",
                              over === key && "bg-ok/10",
                            )}
                            style={{ height: ROW / 2 }}
                          >
                            {d >= today && !drag && <span className="pointer-events-none absolute left-1.5 top-0.5 hidden text-[10px] font-medium text-(--ink-muted) group-hover/slot:block">+ {t}</span>}
                          </div>
                        );
                      }),
                    )}
                    {timed.map((i) => {
                      const start = minutes(i.due_time!);
                      const top = ((Math.max(start, START_HOUR * 60) - START_HOUR * 60) / 60) * ROW;
                      const lane = lanes.get(i.id) ?? { index: 0, count: 1 };
                      return (
                        <div
                          key={i.id}
                          className="absolute px-0.5"
                          style={{ top: top + 1, height: Math.round(ROW * 0.78), left: `${(lane.index / lane.count) * 100}%`, width: `${100 / lane.count}%` }}
                        >
                          <EventChip item={i} today={today} onOpen={onOpen} onFollowup={onFollowup} timed onDragStart={() => setDrag({ id: i.id })} onDragEnd={() => { setDrag(null); setOver(null); }} />
                        </div>
                      );
                    })}
                    {d === now.date && now.min >= START_HOUR * 60 && now.min <= END_HOUR * 60 && (
                      <div className="pointer-events-none absolute inset-x-0 z-10 flex items-center" style={{ top: ((now.min - START_HOUR * 60) / 60) * ROW }}>
                        <span className="-ml-1 size-2 rounded-full bg-danger" />
                        <span className="h-px flex-1 bg-danger" />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
      <p className="border-t border-(--border-card) bg-(--surface-canvas) px-3 py-1.5 text-[11px] text-(--ink-muted)">
        Clic en un hueco para agendar · arrastra una actividad para cambiarla de día u hora · {hhmm(START_HOUR * 60)}–{hhmm(END_HOUR * 60)}
      </p>
    </div>
  );
}

function EventChip({
  item,
  today,
  onOpen,
  onFollowup,
  onDragStart,
  onDragEnd,
  timed = false,
}: {
  item: AgendaItem;
  today: string;
  onOpen: (i: AgendaItem) => void;
  onFollowup: (i: AgendaItem) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  timed?: boolean;
}) {
  const tr = useTr(CRM_AGENDA);
  const followup = item.source === "followup";
  const overdue = !item.done_at && item.due_date < today;
  const color = item.kind === "seguimiento" ? "#B0A99A" : taskKind(item.kind).color;
  const stage = stageOf(item.record.kind, item.record.stage);
  return (
    <button
      type="button"
      draggable={!followup && !item.done_at}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", item.id);
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      onClick={(e) => {
        e.stopPropagation();
        if (followup) onFollowup(item);
        else onOpen(item);
      }}
      title={`${followup ? tr("Sin actividad agendada") : item.title} · ${item.record.name}${item.doc ? ` · ${item.doc.label}` : ""}`}
      className={cn(
        "group flex w-full min-w-0 items-start gap-1.5 overflow-hidden rounded-lg border px-1.5 py-1 text-left transition-all hover:-translate-y-px hover:shadow-(--shadow-card)",
        timed && "h-full",
        followup ? "border-dashed border-(--border-card) bg-white" : overdue ? "border-danger/30 bg-danger/5" : "border-transparent",
        !followup && !item.done_at && "cursor-grab active:cursor-grabbing",
      )}
      style={!followup && !overdue ? { backgroundColor: `color-mix(in srgb, ${color} 12%, white)`, borderLeft: `3px solid ${color}` } : undefined}
    >
      <TaskIcon kind={item.kind} className="mt-px size-4 rounded" tone={false} />
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate text-[11px] font-medium leading-tight", overdue ? "text-danger" : "text-(--ink)")}>
          {item.due_time && <span className="mr-1 tabular-nums">{item.due_time}</span>}
          {followup ? tr("Agendar seguimiento") : item.title}
        </span>
        <span className="flex min-w-0 items-center gap-1 text-[10px] leading-tight text-(--ink-muted)">
          <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: stage?.color }} />
          <span className="truncate">{item.record.name}</span>
        </span>
      </span>
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Mes                                                                 */
/* ------------------------------------------------------------------ */

function MonthGrid({
  items,
  today,
  cursor,
  onOpen,
  onFollowup,
  onMove,
  onDay,
  onSlot,
}: {
  items: AgendaItem[];
  today: string;
  cursor: string;
  onOpen: (i: AgendaItem) => void;
  onFollowup: (i: AgendaItem) => void;
  onMove: (i: AgendaItem, date: string, time: string | null) => void;
  onDay: (d: string) => void;
  onSlot: (date: string, time: string | null) => void;
}) {
  const tr = useTr(CRM_AGENDA);
  const [drag, setDrag] = useState<Drag>(null);
  const [over, setOver] = useState<string | null>(null);
  const first = monthStart(cursor);
  const start = weekStart(first);
  const cells = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const month = first.slice(0, 7);
  const byId = new Map(items.map((i) => [i.id, i]));
  const weekdays = cells.slice(0, 7).map((d) => fmt(d, { weekday: "short" }));

  return (
    <div className="overflow-hidden rounded-2xl border border-(--border-card) bg-white">
      <div className="grid grid-cols-7 border-b border-(--border-card) bg-(--surface-canvas)">
        {weekdays.map((w) => (
          <p key={w} className="px-2 py-2 text-center text-[11px] font-medium uppercase tracking-wide text-(--ink-muted)">{w}</p>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {cells.map((d, idx) => {
          const list = items.filter((i) => i.due_date === d).sort((a, b) => (a.due_time ?? "99").localeCompare(b.due_time ?? "99"));
          const inMonth = d.slice(0, 7) === month;
          return (
            <div
              key={d}
              onDragOver={(e) => {
                if (!drag || d < today) return;
                e.preventDefault();
                if (over !== d) setOver(d);
              }}
              onDragLeave={() => over === d && setOver(null)}
              onDrop={(e) => {
                e.preventDefault();
                const it = drag ? byId.get(drag.id) : null;
                setDrag(null);
                setOver(null);
                if (it && d >= today && it.due_date !== d) onMove(it, d, it.due_time);
              }}
              onClick={(e) => e.target === e.currentTarget && onSlot(d, null)}
              className={cn(
                "min-h-28 border-(--border-card) p-1.5",
                idx % 7 !== 0 && "border-l",
                idx >= 7 && "border-t",
                !inMonth && "bg-(--surface-canvas)/70",
                d >= today && "cursor-pointer hover:bg-(--surface-canvas)",
                over === d && "bg-ok/10 ring-2 ring-inset ring-ok/30",
              )}
            >
              <button
                type="button"
                onClick={() => onDay(d)}
                className={cn(
                  "mb-1 flex size-6 items-center justify-center rounded-full text-xs font-semibold tabular-nums hover:bg-(--surface-subtle)",
                  d === today ? "bg-ok text-white hover:bg-ok" : inMonth ? "text-(--ink)" : "text-(--ink-muted)/60",
                )}
                aria-label={tr("Ver {when}", { when: fmt(d, { weekday: "long", day: "numeric", month: "long" }) })}
              >
                {fmt(d, { day: "numeric" })}
              </button>
              <div className="space-y-1">
                {list.slice(0, 3).map((i) => (
                  <EventChip key={i.id} item={i} today={today} onOpen={onOpen} onFollowup={onFollowup} onDragStart={() => setDrag({ id: i.id })} onDragEnd={() => { setDrag(null); setOver(null); }} />
                ))}
                {list.length > 3 && (
                  <button type="button" onClick={() => onDay(d)} className="px-1 text-[11px] font-medium text-(--ink-muted) hover:text-(--ink)">
                    +{list.length - 3} más
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Agendar desde un hueco                                              */
/* ------------------------------------------------------------------ */

function SlotDialog({ slot, today, onClose, onCreated }: { slot: { date: string; time: string | null } | null; today: string; onClose: () => void; onCreated: (i: AgendaItem) => void }) {
  const tr = useTr(CRM_AGENDA);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<AgendaRecordHit[] | null>(null);
  const [record, setRecord] = useState<AgendaRecordHit | null>(null);

  useEffect(() => {
    if (!slot) {
      setQ("");
      setHits(null);
      setRecord(null);
    }
  }, [slot]);
  useEffect(() => {
    if (q.trim().length < 2) {
      setHits(null);
      return;
    }
    let alive = true;
    const t = setTimeout(() => void searchAgendaRecords(q).then((r) => alive && setHits(r)), 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q]);

  const when = slot ? `${fmt(slot.date, { weekday: "long", day: "numeric", month: "long" })}${slot.time ? ` · ${slot.time}` : ""}` : "";

  return (
    <Dialog open={slot !== null} onClose={onClose} title={tr("Agendar actividad")} description={when}>
      {slot &&
        (record ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 rounded-lg bg-(--surface-canvas) px-3 py-2 text-xs">
              <span className="min-w-0 truncate">
                <span className="mr-1.5 rounded bg-white px-1 py-px text-[10px] font-medium uppercase">{record.kind === "deal" ? "Deal" : "Lead"}</span>
                {record.name}
              </span>
              <button type="button" onClick={() => setRecord(null)} className="shrink-0 font-medium text-(--ink-muted) hover:text-(--ink)">
                {tr("Cambiar")}
              </button>
            </div>
            <TaskComposer recordKind={record.kind} recordId={record.id} today={today} initialDate={slot.date} initialTime={slot.time} onCancel={onClose} onCreated={onCreated} />
          </div>
        ) : (
          <div className="space-y-2">
            <SearchInput autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("¿Con quién? Busca el deal o lead")} aria-label={tr("Buscar deal o lead")} />
            {hits === null ? (
              <p className="px-1 text-xs text-(--ink-muted)">{tr("Escribe al menos 2 letras del nombre del deal o lead.")}</p>
            ) : hits.length === 0 ? (
              <p className="px-1 text-xs text-(--ink-muted)">{tr("Sin resultados activos con ese nombre.")}</p>
            ) : (
              <div className="max-h-72 divide-y divide-(--border-card) overflow-y-auto rounded-xl border border-(--border-card)">
                {hits.map((h) => {
                  const st = stageOf(h.kind, h.stage);
                  return (
                    <button key={`${h.kind}:${h.id}`} type="button" onClick={() => setRecord(h)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs hover:bg-(--surface-canvas)">
                      <span className="rounded bg-(--surface-subtle) px-1 py-px text-[10px] font-medium uppercase">{h.kind === "deal" ? "Deal" : "Lead"}</span>
                      <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: st?.color }} />
                      <span className="min-w-0 flex-1 truncate text-(--ink)">{h.name}</span>
                      <span className="shrink-0 text-[11px] text-(--ink-muted)">{st?.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
            <div className="flex justify-end">
              <Button size="sm" variant="ghost" onClick={onClose}>
                {tr("Cancelar")}
              </Button>
            </div>
          </div>
        ))}
    </Dialog>
  );
}
