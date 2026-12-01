"use client";

import { useEffect, useMemo, useState } from "react";
import { SegmentedControl, Select, cn } from "@/components/ui";
import { Dialog } from "@/components/ui/overlay";
import { BUCKETS, TASK_KINDS, addDays, bucketOf, sortAgenda, weekStart, type AgendaItem, type Bucket } from "@/lib/crm/agenda";
import { AgendaRow } from "./agenda-row";
import { TaskComposer, TaskIcon } from "./task-parts";

type Seller = { id: string; name: string };

const TONE: Record<Bucket, string> = {
  vencidas: "text-danger",
  hoy: "text-ok",
  manana: "text-(--ink)",
  semana: "text-(--ink)",
  despues: "text-(--ink-muted)",
};

/** Agenda de seguimiento tipo Pipedrive: qué hay que hacer, con quién y cuándo. */
export function AgendaView({
  items: initial,
  doneToday: initialDone,
  today,
  names,
  sellers,
  canSeeAll,
  owner,
  currentUserId,
}: {
  items: AgendaItem[];
  doneToday: AgendaItem[];
  today: string;
  names: Record<string, string>;
  sellers: Seller[];
  canSeeAll: boolean;
  owner: string | null;
  currentUserId: string;
}) {
  const [items, setItems] = useState(initial);
  const [doneToday, setDoneToday] = useState(initialDone);
  useEffect(() => setItems(initial), [initial]);
  useEffect(() => setDoneToday(initialDone), [initialDone]);

  const [view, setView] = useState<"lista" | "semana">("lista");
  const [who, setWho] = useState<string>(owner ?? (canSeeAll ? "todos" : currentUserId));
  const [type, setType] = useState<string>("todas");
  const [focus, setFocus] = useState<Bucket | "sin" | null>(null);
  const [scheduling, setScheduling] = useState<{ item: AgendaItem; next: boolean } | null>(null);
  const [week, setWeek] = useState(weekStart(today));
  const [showDone, setShowDone] = useState(false);

  const visible = useMemo(
    () =>
      items
        .filter((i) => who === "todos" || i.owner_id === who)
        .filter((i) => type === "todas" || (type === "seguimiento" ? i.source === "followup" : i.kind === type))
        .sort(sortAgenda),
    [items, who, type],
  );
  const counts = useMemo(() => {
    const c = { vencidas: 0, hoy: 0, semana: 0, sin: 0 };
    for (const i of visible) {
      const b = bucketOf(i.due_date, today);
      if (b === "vencidas") c.vencidas++;
      if (b === "hoy") c.hoy++;
      if (b === "manana" || b === "semana") c.semana++;
      if (i.source === "followup") c.sin++;
    }
    return c;
  }, [visible, today]);

  const listed = visible.filter((i) => {
    if (!focus) return true;
    if (focus === "sin") return i.source === "followup";
    if (focus === "semana") return ["manana", "semana"].includes(bucketOf(i.due_date, today));
    return bucketOf(i.due_date, today) === focus;
  });

  const change = (id: string) => (next: AgendaItem | null) => {
    setItems((prev) => (next && !next.done_at ? prev.map((i) => (i.id === id ? next : i)) : prev.filter((i) => i.id !== id)));
    if (next?.done_at) setDoneToday((prev) => [next, ...prev]);
  };
  const ownerName = (id: string | null) => (id ? (names[id] ?? null) : null);

  const cards: { key: Bucket | "sin"; label: string; value: number; tone: string }[] = [
    { key: "vencidas", label: "Vencidas", value: counts.vencidas, tone: "text-danger" },
    { key: "hoy", label: "Para hoy", value: counts.hoy, tone: "text-ok" },
    { key: "semana", label: "Próximos 7 días", value: counts.semana, tone: "text-(--ink)" },
    { key: "sin", label: "Sin actividad agendada", value: counts.sin, tone: "text-warning" },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight text-(--ink) sm:text-3xl">Agenda</h1>
        <div className="flex flex-wrap items-center gap-2">
          {canSeeAll && (
            <Select aria-label="Vendedor" value={who} onChange={(e) => setWho(e.target.value)} className="h-9 w-48 text-xs">
              <option value="todos">Todo el equipo</option>
              <option value={currentUserId}>Mis actividades</option>
              {sellers
                .filter((s) => s.id !== currentUserId)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </Select>
          )}
          <SegmentedControl
            label="Vista"
            size="sm"
            value={view}
            onChange={setView}
            options={[
              { value: "lista", label: "Lista" },
              { value: "semana", label: "Semana" },
            ]}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {cards.map((c) => (
          <button
            key={c.key}
            type="button"
            onClick={() => setFocus((f) => (f === c.key ? null : c.key))}
            aria-pressed={focus === c.key}
            className={cn(
              "rounded-(--radius-card) border bg-white p-4 text-left shadow-(--shadow-card) transition-all hover:-translate-y-0.5",
              focus === c.key ? "border-(--ink)/40 ring-2 ring-(--ink)/10" : "border-(--border-card)",
            )}
          >
            <p className="text-xs font-medium text-(--ink-muted)">{c.label}</p>
            <p className={cn("mt-1 text-3xl font-semibold tabular-nums", c.value ? c.tone : "text-(--ink-muted)/50")}>{c.value}</p>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Tipo">
        {[{ code: "todas", label: "Todas" }, ...TASK_KINDS, { code: "seguimiento", label: "Sin actividad" }].map((k) => (
          <button
            key={k.code}
            type="button"
            role="radio"
            aria-checked={type === k.code}
            onClick={() => setType(k.code)}
            className={cn(
              "flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
              type === k.code ? "border-transparent bg-(--maya-neutral-black) !text-white" : "border-(--border-card) bg-white text-(--ink) hover:bg-(--surface-subtle)",
            )}
          >
            {k.label}
          </button>
        ))}
        {focus && (
          <button type="button" onClick={() => setFocus(null)} className="ml-1 text-xs font-medium text-(--ink-muted) underline">
            Quitar filtro
          </button>
        )}
      </div>

      {view === "lista" ? (
        <div className="space-y-4">
          {BUCKETS.map((b) => {
            const rows = listed.filter((i) => bucketOf(i.due_date, today) === b.key);
            if (!rows.length) return null;
            return (
              <section key={b.key} style={{ animation: "maya-fade-up 240ms ease-out" }}>
                <h2 className={cn("mb-2 flex items-center gap-2 text-sm font-semibold", TONE[b.key])}>
                  {b.label}
                  <span className="rounded-full bg-(--surface-subtle) px-2 py-0.5 text-[11px] font-medium tabular-nums text-(--ink-muted)">{rows.length}</span>
                </h2>
                <div className="divide-y divide-(--border-card) overflow-hidden rounded-xl border border-(--border-card) bg-white">
                  {rows.map((i) => (
                    <AgendaRow
                      key={i.id}
                      item={i}
                      today={today}
                      ownerName={canSeeAll ? ownerName(i.owner_id) : undefined}
                      onChanged={change(i.id)}
                      onDone={(it) => setScheduling({ item: it, next: true })}
                      onSchedule={(it) => setScheduling({ item: it, next: false })}
                    />
                  ))}
                </div>
              </section>
            );
          })}
          {!listed.length && (
            <div className="rounded-(--radius-card) border border-dashed border-(--border-card) bg-white px-6 py-12 text-center">
              <p className="text-sm font-medium text-(--ink)">Todo al día</p>
              <p className="mt-1 text-xs text-(--ink-muted)">No hay actividades {focus ? "con este filtro" : "pendientes"}.</p>
            </div>
          )}
          {doneToday.length > 0 && (
            <section>
              <button type="button" onClick={() => setShowDone((s) => !s)} className="mb-2 text-sm font-semibold text-(--ink-muted) hover:text-(--ink)">
                {showDone ? "▾" : "▸"} Hechas hoy ({doneToday.length})
              </button>
              {showDone && (
                <div className="divide-y divide-(--border-card) overflow-hidden rounded-xl border border-(--border-card) bg-white">
                  {doneToday.map((i) => (
                    <AgendaRow key={i.id} item={i} today={today} ownerName={canSeeAll ? ownerName(i.owner_id) : undefined} />
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      ) : (
        <WeekView items={listed} today={today} week={week} onWeek={setWeek} onOpen={(it) => it.source === "followup" && setScheduling({ item: it, next: false })} />
      )}

      <Dialog
        open={scheduling !== null}
        onClose={() => setScheduling(null)}
        title={scheduling?.next ? "¿Cuál es el siguiente paso?" : "Agendar actividad"}
        description={scheduling?.item.record.name}
      >
        {scheduling && (
          <TaskComposer
            recordKind={scheduling.item.record.kind}
            recordId={scheduling.item.record.id}
            today={today}
            onCancel={() => setScheduling(null)}
            onCreated={(created) => {
              setItems((prev) => [...prev.filter((i) => i.id !== `fu:${created.record.kind}:${created.record.id}`), created]);
              setScheduling(null);
            }}
          />
        )}
      </Dialog>
    </div>
  );
}

function WeekView({ items, today, week, onWeek, onOpen }: { items: AgendaItem[]; today: string; week: string; onWeek: (w: string) => void; onOpen: (i: AgendaItem) => void }) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i));
  const overdue = items.filter((i) => i.due_date < today && i.due_date < week);
  const fmt = (d: string) => new Intl.DateTimeFormat("es-MX", { weekday: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
  const range = `${new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${week}T12:00:00Z`))} – ${new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${days[6]}T12:00:00Z`))}`;
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => onWeek(addDays(week, -7))} className="flex size-8 items-center justify-center rounded-full border border-(--border-card) bg-white text-(--ink) hover:bg-(--surface-subtle)" aria-label="Semana anterior">
          ‹
        </button>
        <button type="button" onClick={() => onWeek(addDays(week, 7))} className="flex size-8 items-center justify-center rounded-full border border-(--border-card) bg-white text-(--ink) hover:bg-(--surface-subtle)" aria-label="Semana siguiente">
          ›
        </button>
        <button type="button" onClick={() => onWeek(weekStart(today))} className="rounded-full border border-(--border-card) bg-white px-3 py-1 text-xs font-medium hover:bg-(--surface-subtle)">
          Hoy
        </button>
        <span className="ml-2 text-sm font-medium capitalize text-(--ink)">{range}</span>
        {overdue.length > 0 && <span className="ml-auto rounded-full bg-danger/10 px-2.5 py-1 text-xs font-medium text-danger">{overdue.length} vencidas antes de esta semana</span>}
      </div>
      <div className="grid grid-cols-7 gap-2">
        {days.map((d) => {
          const dayItems = items.filter((i) => i.due_date === d);
          const isToday = d === today;
          return (
            <div key={d} className={cn("min-h-64 rounded-xl border bg-white p-2", isToday ? "border-ok/50 ring-2 ring-ok/10" : "border-(--border-card)")}>
              <p className={cn("mb-2 px-1 text-xs font-medium capitalize", isToday ? "text-ok" : d < today ? "text-(--ink-muted)" : "text-(--ink)")}>{fmt(d)}</p>
              <div className="space-y-1.5">
                {dayItems.map((i) => (
                  <a
                    key={i.id}
                    href={i.record.kind === "deal" ? `/crm/deals?deal=${i.record.id}` : `/crm/leads?lead=${i.record.id}`}
                    onClick={(e) => {
                      if (i.source === "followup") {
                        e.preventDefault();
                        onOpen(i);
                      }
                    }}
                    className={cn("block rounded-lg border px-2 py-1.5 transition-colors hover:bg-(--surface-canvas)", i.due_date < today ? "border-danger/30 bg-danger/5" : "border-(--border-card)")}
                    title={`${i.title} · ${i.record.name}`}
                  >
                    <span className="flex items-center gap-1.5">
                      <TaskIcon kind={i.kind} className="size-5 rounded-md" />
                      <span className="truncate text-[11px] font-medium text-(--ink)">{i.source === "followup" ? "Agendar" : i.title}</span>
                    </span>
                    <span className="mt-0.5 block truncate text-[10px] text-(--ink-muted)">
                      {i.due_time ? `${i.due_time} · ` : ""}
                      {i.record.name}
                    </span>
                  </a>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
