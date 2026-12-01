"use client";

import { useState, useTransition } from "react";
import { Alert, Button, Input, cn, useToast } from "@/components/ui";
import { TASK_KINDS, addBusinessDays, addDays, nextMonday, taskKind, type AgendaItem, type TaskKind } from "@/lib/crm/agenda";
import { createTask } from "@/app/(workspace)/crm/agenda-actions";

const ICONS: Record<TaskKind | "seguimiento", React.ReactNode> = {
  llamada: <path d="M5 4h3l2 5-2.5 1.5a11 11 0 0 0 5 5L14 13l5 2v3a2 2 0 0 1-2 2A15 15 0 0 1 3 6a2 2 0 0 1 2-2" />,
  whatsapp: <path d="M4 20l1.3-3.9A8 8 0 1 1 8 19zM9 9.5c0 3 2.5 5.5 5.5 5.5l1-1.5-2-1-1 1a4 4 0 0 1-2-2l1-1-1-2z" />,
  reunion: (
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3 19a6 6 0 0 1 12 0M16 11a3 3 0 1 0 0-6M17 19h4a5 5 0 0 0-4-5" />
    </>
  ),
  visita: (
    <>
      <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" />
      <circle cx="12" cy="9.5" r="2.5" />
    </>
  ),
  correo: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </>
  ),
  tarea: <path d="M9 11.5 11 13.5 15.5 9M5 4h14v16H5z" />,
  seguimiento: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
};

export function TaskIcon({ kind, className, tone = true }: { kind: TaskKind | "seguimiento"; className?: string; tone?: boolean }) {
  const color = kind === "seguimiento" ? "#B0A99A" : taskKind(kind).color;
  return (
    <span
      className={cn("inline-flex size-7 shrink-0 items-center justify-center rounded-lg", className)}
      style={tone ? { backgroundColor: `color-mix(in srgb, ${color} 14%, white)`, color } : undefined}
    >
      <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {ICONS[kind]}
      </svg>
    </span>
  );
}

/** Fechas rápidas como en Pipedrive. */
export function quickDates(today: string) {
  return [
    { label: "Hoy", value: today },
    { label: "Mañana", value: addDays(today, 1) },
    { label: "En 2 días hábiles", value: addBusinessDays(today, 2) },
    { label: "Lunes", value: nextMonday(today) },
    { label: "En 1 semana", value: addDays(today, 7) },
  ];
}

const SUGGESTED: Record<TaskKind, string> = {
  llamada: "Llamar",
  whatsapp: "Escribir por WhatsApp",
  reunion: "Reunión",
  visita: "Visita al showroom",
  correo: "Enviar correo",
  tarea: "Pendiente",
};

/** Agendar el próximo paso: tipo, qué, cuándo (y a qué hora). */
export function TaskComposer({
  recordKind,
  recordId,
  today,
  title,
  onCreated,
  onCancel,
}: {
  recordKind: "lead" | "deal";
  recordId: string;
  today: string;
  title?: string;
  onCreated: (item: AgendaItem) => void;
  onCancel?: () => void;
}) {
  const toast = useToast();
  const [kind, setKind] = useState<TaskKind>("llamada");
  const [text, setText] = useState("");
  const [date, setDate] = useState(addBusinessDays(today, 1));
  const [time, setTime] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const r = await createTask({ recordKind, recordId, kind, title: text.trim() || SUGGESTED[kind], dueDate: date, dueTime: time || null, notes });
      if (!r.ok) return setError(r.error);
      toast.ok("Agendado.");
      onCreated(r.data!);
    });
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl border border-(--border-card) bg-white p-3 shadow-xs" style={{ animation: "maya-fade-up 200ms ease-out" }}>
      {title && <p className="text-xs font-medium text-(--ink)">{title}</p>}
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Tipo de actividad">
        {TASK_KINDS.map((k) => (
          <button
            key={k.code}
            type="button"
            role="radio"
            aria-checked={kind === k.code}
            onClick={() => setKind(k.code)}
            className={cn(
              "flex items-center gap-1.5 rounded-full border py-1 pl-1 pr-2.5 text-xs font-medium transition-colors",
              kind === k.code ? "border-transparent bg-(--maya-neutral-black) !text-white" : "border-(--border-card) text-(--ink) hover:bg-(--surface-subtle)",
            )}
          >
            <TaskIcon kind={k.code} className="size-5 rounded-full" tone={kind !== k.code} />
            {k.label}
          </button>
        ))}
      </div>
      <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={SUGGESTED[kind]} aria-label="Qué hay que hacer" maxLength={160} />
      <div className="flex flex-wrap items-center gap-1.5">
        {quickDates(today).map((q) => (
          <button
            key={q.label}
            type="button"
            onClick={() => setDate(q.value)}
            className={cn("rounded-full px-2.5 py-1 text-xs font-medium transition-colors", date === q.value ? "bg-(--ink) !text-white" : "bg-(--surface-subtle) text-(--ink) hover:bg-(--border-card)")}
          >
            {q.label}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <Input type="date" value={date} min={today} onChange={(e) => setDate(e.target.value)} aria-label="Fecha" className="h-9 w-40" required />
        <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="Hora (opcional)" className="h-9 w-28" step={900} />
        <span className="text-[11px] text-(--ink-muted)">hora opcional</span>
      </div>
      <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Nota (opcional)" aria-label="Nota" maxLength={2000} />
      {error && <Alert tone="danger">{error}</Alert>}
      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button size="sm" variant="ghost" onClick={onCancel}>
            Ahora no
          </Button>
        )}
        <Button size="sm" type="submit" disabled={pending}>
          {pending ? "Agendando…" : "Agendar"}
        </Button>
      </div>
    </form>
  );
}
