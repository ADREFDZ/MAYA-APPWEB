"use client";

import { useEffect, useMemo, useState } from "react";
import { SegmentedControl, Select, cn, useToast } from "@/components/ui";
import { Dialog } from "@/components/ui/overlay";
import { BUCKETS, TASK_KINDS, bucketOf, sortAgenda, type AgendaItem, type Bucket } from "@/lib/crm/agenda";
import { rescheduleTask } from "@/app/(workspace)/crm/agenda-actions";
import { AgendaRow } from "./agenda-row";
import { CalendarView, type CalendarMode } from "./calendar-view";
import { TaskComposer } from "./task-parts";
import { useTr } from "@/lib/i18n/client";
import { CRM_AGENDA } from "@/lib/i18n/phrases/crm-agenda";
import { useLocale } from "@/lib/i18n/client";
import { INTL_LOCALE } from "@/lib/i18n";
import { useTrLoose } from "@/lib/i18n/client";

type View = CalendarMode | "lista";
const VIEW_KEY = "maya:agenda:vista";
const VIEWS: View[] = ["dia", "semana", "mes", "lista"];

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
  const tl = useTrLoose(CRM_AGENDA);
  const locale = useLocale();
  const tr = useTr(CRM_AGENDA);
  const [items, setItems] = useState(initial);
  const [doneToday, setDoneToday] = useState(initialDone);
  useEffect(() => setItems(initial), [initial]);
  useEffect(() => setDoneToday(initialDone), [initialDone]);

  const toast = useToast();
  // Semana por defecto (decisión de Adrian); cada quien puede quedarse con otra vista en su navegador.
  const [view, setViewState] = useState<View>("semana");
  useEffect(() => {
    try {
      const v = window.localStorage.getItem(VIEW_KEY) as View | null;
      if (v && VIEWS.includes(v)) setViewState(v);
    } catch {
      /* sin almacenamiento: se queda en semana */
    }
  }, []);
  const setView = (v: View) => {
    setViewState(v);
    try {
      window.localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* ignorar */
    }
  };
  const [cursor, setCursor] = useState(today);
  const [who, setWho] = useState<string>(owner ?? (canSeeAll ? "todos" : currentUserId));
  const [type, setType] = useState<string>("todas");
  const [focus, setFocus] = useState<Bucket | "sin" | null>(null);
  const [scheduling, setScheduling] = useState<{ item: AgendaItem; next: boolean } | null>(null);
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

  // Arrastrar en el calendario: se ve al instante y se revierte si no se pudo guardar.
  const move = (item: AgendaItem, date: string, time: string | null) => {
    const before = item;
    const moved = { ...item, due_date: date, due_time: time };
    setItems((prev) => prev.map((i) => (i.id === item.id ? moved : i)));
    void rescheduleTask(item.id, date, time).then((r) => {
      if (r.ok) return void toast.ok(tr("Reprogramada: {date}", { date: `${new Intl.DateTimeFormat(INTL_LOCALE[locale], { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`))}${time ? ` ${time}` : ""}` }));
      setItems((prev) => prev.map((i) => (i.id === item.id ? before : i)));
      toast.error(r.error);
    });
  };

  const switcher = (
    <SegmentedControl
      label={tr("Vista")}
      size="sm"
      value={view}
      onChange={setView}
      options={[
        { value: "dia", label: tr("Día") },
        { value: "semana", label: tr("Semana") },
        { value: "mes", label: tr("Mes") },
        { value: "lista", label: tr("Lista") },
      ]}
    />
  );

  const cards: { key: Bucket | "sin"; label: string; value: number; tone: string }[] = [
    { key: "vencidas", label: tr("Vencidas"), value: counts.vencidas, tone: "text-danger" },
    { key: "hoy", label: tr("Para hoy"), value: counts.hoy, tone: "text-ok" },
    { key: "semana", label: tr("Próximos 7 días"), value: counts.semana, tone: "text-(--ink)" },
    { key: "sin", label: tr("Sin actividad agendada"), value: counts.sin, tone: "text-warning" },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight text-(--ink) sm:text-3xl">{tr("Agenda")}</h1>
        <div className="flex flex-wrap items-center gap-2">
          {canSeeAll && (
            <Select aria-label={tr("Vendedor")} value={who} onChange={(e) => setWho(e.target.value)} className="h-9 w-48 text-xs">
              <option value="todos">{tr("Todo el equipo")}</option>
              <option value={currentUserId}>{tr("Mis actividades")}</option>
              {sellers
                .filter((s) => s.id !== currentUserId)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </Select>
          )}

        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {cards.map((c) => (
          <button
            key={c.key}
            type="button"
            onClick={() => {
              setFocus((f) => (f === c.key ? null : c.key));
              if (view !== "lista") setView("lista");
            }}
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

      <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label={tr("Tipo")}>
        {[{ code: "todas", label: tr("Todas") }, ...TASK_KINDS, { code: "seguimiento", label: tr("Sin actividad") }].map((k) => (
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
            {tl(k.label)}
          </button>
        ))}
        {focus && (
          <button type="button" onClick={() => setFocus(null)} className="ml-1 text-xs font-medium text-(--ink-muted) underline">
            {tr("Quitar filtro")}
          </button>
        )}
      </div>

      {view === "lista" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-(--ink)">{tr("Pendientes por fecha")}</h2>
            <div className="ml-auto">{switcher}</div>
          </div>
          {BUCKETS.map((b) => {
            const rows = listed.filter((i) => bucketOf(i.due_date, today) === b.key);
            if (!rows.length) return null;
            return (
              <section key={b.key} style={{ animation: "maya-fade-up 240ms ease-out" }}>
                <h2 className={cn("mb-2 flex items-center gap-2 text-sm font-semibold", TONE[b.key])}>
                  {tl(b.label)}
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
              <p className="text-sm font-medium text-(--ink)">{tr("Todo al día")}</p>
              <p className="mt-1 text-xs text-(--ink-muted)">{focus ? tr("No hay actividades con este filtro.") : tr("No hay actividades pendientes.")}</p>
            </div>
          )}
          {doneToday.length > 0 && (
            <section>
              <button type="button" onClick={() => setShowDone((s) => !s)} className="mb-2 text-sm font-semibold text-(--ink-muted) hover:text-(--ink)">
                {showDone ? "▾" : "▸"} {tr("Hechas hoy ({n})", { n: doneToday.length })}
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
        <CalendarView
          mode={view}
          items={visible}
          today={today}
          cursor={cursor}
          onCursor={setCursor}
          onMode={setView}
          onMove={move}
          onChanged={(id, n) => change(id)(n)}
          onDone={(it) => setScheduling({ item: it, next: true })}
          onScheduleFollowup={(it) => setScheduling({ item: it, next: false })}
          onCreated={(created) => setItems((prev) => [...prev.filter((i) => i.id !== `fu:${created.record.kind}:${created.record.id}`), created])}
          ownerName={canSeeAll ? ownerName : undefined}
          switcher={switcher}
        />
      )}

      <Dialog
        open={scheduling !== null}
        onClose={() => setScheduling(null)}
        title={scheduling?.next ? tr("¿Cuál es el siguiente paso?") : tr("Agendar actividad")}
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
