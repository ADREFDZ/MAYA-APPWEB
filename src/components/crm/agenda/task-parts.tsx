"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Alert, Button, Input, cn, useToast } from "@/components/ui";
import { ERP_ENABLED } from "@/config/features";
import { docHref } from "@/lib/crm/config";
import { TASK_KINDS, addBusinessDays, addDays, nextMonday, taskKind, type AgendaItem, type TaskDoc, type TaskKind } from "@/lib/crm/agenda";
import { createTask } from "@/app/(workspace)/crm/agenda-actions";
import { useTr } from "@/lib/i18n/client";
import { CRM_AGENDA } from "@/lib/i18n/phrases/crm-agenda";
import { useTrLoose } from "@/lib/i18n/client";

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

const DOC_ICON: Record<TaskDoc["type"], React.ReactNode> = {
  cotizacion: <path d="M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5" />,
  pedido: <path d="M5 7h14l-1.5 10.5a2 2 0 0 1-2 1.5h-7a2 2 0 0 1-2-1.5zM9 7V5a3 3 0 0 1 6 0v2" />,
  remision: <path d="M3 7h11v9H3zM14 10h4l3 3v3h-7M7 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM17 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z" />,
};

/** Etiqueta del documento del ERP de una actividad («Pedido 9006»), con enlace si el ERP está activo. */
export function DocChip({ doc, auto, className }: { doc: TaskDoc; auto?: boolean; className?: string }) {
  const tr = useTr(CRM_AGENDA);
  const href = ERP_ENABLED ? docHref(doc.type, doc.id) : null;
  const body = (
    <>
      <svg viewBox="0 0 24 24" className="size-3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {DOC_ICON[doc.type]}
      </svg>
      <span className="truncate">{doc.label}</span>
      {auto && <span className="rounded-full bg-white/80 px-1.5 text-[9px] font-semibold uppercase tracking-wide text-(--ink-muted)">auto</span>}
    </>
  );
  const cls = cn(
    "inline-flex max-w-full items-center gap-1 rounded-full border border-(--border-card) bg-(--surface-subtle) px-2 py-0.5 text-[11px] font-medium text-(--ink)",
    href && "transition-colors hover:border-(--ink)/30 hover:bg-white",
    className,
  );
  return href ? (
    <Link href={href} className={cls} title={tr("Abrir {name}", { name: doc.label })} onClick={(e) => e.stopPropagation()}>
      {body}
    </Link>
  ) : (
    <span className={cls}>{body}</span>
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
  doc,
  initialKind,
  initialTitle,
  initialDate,
  initialTime,
  onCreated,
  onCancel,
}: {
  recordKind: "lead" | "deal";
  recordId: string;
  today: string;
  title?: string;
  /** Agendar desde un documento del ERP: la actividad queda ligada a él. */
  doc?: TaskDoc | null;
  initialKind?: TaskKind;
  initialTitle?: string;
  /** Desde un hueco del calendario: fecha y hora ya elegidas. */
  initialDate?: string;
  initialTime?: string | null;
  onCreated: (item: AgendaItem) => void;
  onCancel?: () => void;
}) {
  const tl = useTrLoose(CRM_AGENDA);
  const tr = useTr(CRM_AGENDA);
  const toast = useToast();
  const [kind, setKind] = useState<TaskKind>(initialKind ?? "llamada");
  const [text, setText] = useState(initialTitle ?? "");
  const [date, setDate] = useState(initialDate ?? addBusinessDays(today, 1));
  const [time, setTime] = useState(initialTime ?? "");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const r = await createTask({
        recordKind,
        recordId,
        kind,
        title: text.trim() || SUGGESTED[kind],
        dueDate: date,
        dueTime: time || null,
        notes,
        ref: doc ? { type: doc.type, id: doc.id } : null,
      });
      if (!r.ok) return setError(r.error);
      toast.ok("Agendado.");
      onCreated(r.data!);
    });
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl border border-(--border-card) bg-white p-3 shadow-xs" style={{ animation: "maya-fade-up 200ms ease-out" }}>
      {(title || doc) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {title && <p className="text-xs font-medium text-(--ink)">{title}</p>}
          {doc && (
            <span className="ml-auto flex items-center gap-1.5 text-[11px] text-(--ink-muted)">
              Ligada a <DocChip doc={doc} />
            </span>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={tr("Tipo de actividad")}>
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
            {tl(k.label)}
          </button>
        ))}
      </div>
      <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={tl(SUGGESTED[kind])} aria-label={tr("Qué hay que hacer")} maxLength={160} autoFocus={Boolean(initialTitle)} />
      <div className="flex flex-wrap items-center gap-1.5">
        {quickDates(today).map((q) => (
          <button
            key={q.label}
            type="button"
            onClick={() => setDate(q.value)}
            className={cn("rounded-full px-2.5 py-1 text-xs font-medium transition-colors", date === q.value ? "bg-(--ink) !text-white" : "bg-(--surface-subtle) text-(--ink) hover:bg-(--border-card)")}
          >
            {tl(q.label)}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <Input type="date" value={date} min={today} onChange={(e) => setDate(e.target.value)} aria-label={tr("Fecha")} className="h-9 w-40" required />
        <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label={tr("Hora (opcional)")} className="h-9 w-28" step={900} />
        <span className="text-[11px] text-(--ink-muted)">{tr("hora opcional")}</span>
      </div>
      <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={tr("Nota (opcional)")} aria-label={tr("Nota")} maxLength={2000} />
      {error && <Alert tone="danger">{error}</Alert>}
      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button size="sm" variant="ghost" onClick={onCancel}>
            {tr("Ahora no")}
          </Button>
        )}
        <Button size="sm" type="submit" disabled={pending}>
          {pending ? tr("Agendando…") : tr("Agendar")}
        </Button>
      </div>
    </form>
  );
}
