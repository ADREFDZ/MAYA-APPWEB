"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Button, cn } from "@/components/ui";
import { useRealtime } from "@/lib/realtime";
import { docSuggestions, type AgendaItem, type DocType, type TaskKind, type TaskSuggestion } from "@/lib/crm/agenda";
import { listDocTasks } from "@/app/(workspace)/crm/agenda-actions";
import { AgendaRow } from "./agenda-row";
import { TaskComposer, TaskIcon } from "./task-parts";
import { useTr } from "@/lib/i18n/client";
import { CRM_AGENDA } from "@/lib/i18n/phrases/crm-agenda";

type Composing = { mode: "new" | "next"; kind?: TaskKind; title?: string } | null;

/**
 * «Próximo paso» dentro de una cotización, pedido o remisión (Paso 6, como en Odoo).
 * La actividad se agenda en el deal —cuenta para su seguimiento y sale en la Agenda— y queda
 * ligada a este documento. Ofrece atajos según el estado del documento.
 */
export function DocNextStep({
  dealId,
  dealCode,
  doc,
  status,
  today,
  canEdit,
  realtimeTopic,
}: {
  dealId: string;
  dealCode?: string | null;
  doc: { type: DocType; id: string; label: string };
  status: string;
  today: string;
  canEdit: boolean;
  /** Canal de actividades que puede escuchar quien ve (todas o solo las suyas). */
  realtimeTopic: string;
}) {
  const tr = useTr(CRM_AGENDA);
  const [items, setItems] = useState<AgendaItem[] | null>(null);
  const [otherOpen, setOtherOpen] = useState(0);
  const [composing, setComposing] = useState<Composing>(null);
  const [showDone, setShowDone] = useState(false);

  const reload = useCallback(() => {
    void listDocTasks(dealId, doc.type, doc.id).then((r) => {
      setItems(r.items);
      setOtherOpen(r.otherOpen);
    });
  }, [dealId, doc.type, doc.id]);
  useEffect(reload, [reload]);

  // Tiempo real: si alguien (o el sistema) agenda, completa o quita una actividad de este deal, se ve aquí.
  useRealtime<{ deal_id?: string | null }>(
    [realtimeTopic],
    (c) => {
      const d = c.record?.deal_id ?? c.old?.deal_id;
      if (!d || d === dealId) reload();
    },
    { onResync: reload },
  );

  const open = (items ?? []).filter((i) => !i.done_at);
  const done = (items ?? []).filter((i) => i.done_at);
  const suggestions = docSuggestions(doc.type, status, doc.label);
  const startWith = (s?: TaskSuggestion, mode: "new" | "next" = "new") => setComposing({ mode, kind: s?.kind, title: s?.title });

  return (
    <section className="overflow-hidden rounded-2xl border border-(--border-card) bg-white">
      <header className="flex flex-wrap items-center gap-3 border-b border-(--border-card) bg-(--surface-canvas) px-4 py-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-(--maya-neutral-black) text-white">
          <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <rect x="3.5" y="5" width="17" height="15" rx="2.5" />
            <path d="M3.5 9.5h17M8 3v4M16 3v4M8.5 14l2 2 4-4" />
          </svg>
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-(--ink)">{tr("Próximo paso")}</h2>
          <p className="text-[11px] text-(--ink-muted)">
            Se agenda en el deal{dealCode ? ` ${dealCode}` : ""} y aparece en la Agenda, ligado a este documento.
          </p>
        </div>
        {canEdit && !composing && open.length > 0 && (
          <Button size="sm" variant="secondary" onClick={() => startWith()}>
            {tr("+ Agendar")}
          </Button>
        )}
      </header>

      <div className="space-y-3 p-4">
        {items === null ? (
          <div className="space-y-2">
            <div className="h-12 animate-pulse rounded-xl bg-(--surface-subtle)" />
            <div className="h-8 w-2/3 animate-pulse rounded-xl bg-(--surface-subtle)" />
          </div>
        ) : (
          <>
            {open.length > 0 && (
              <div className="divide-y divide-(--border-card) overflow-hidden rounded-xl border border-(--border-card)">
                {open.map((i) => (
                  <AgendaRow
                    key={i.id}
                    item={{ ...i, doc: null }}
                    today={today}
                    showRecord={false}
                    onChanged={reload}
                    onDone={() => canEdit && startWith(undefined, "next")}
                  />
                ))}
              </div>
            )}

            {open.length === 0 && !composing && (
              <div className="rounded-xl border border-dashed border-(--border-card) bg-(--surface-canvas) p-4">
                <p className="text-[13px] font-medium text-(--ink)">¿Qué sigue con {doc.label.toLowerCase().startsWith("cotiz") ? "esta" : "este"} {doc.label}?</p>
                <p className="mt-0.5 text-[11px] text-(--ink-muted)">
                  {canEdit ? tr("Elige un atajo o agenda otra actividad. Un clic y solo eliges la fecha.") : tr("Sin actividades agendadas para este documento.")}
                </p>
                {canEdit && <SuggestionChips suggestions={suggestions} onPick={(s) => startWith(s)} onOther={() => startWith()} />}
              </div>
            )}

            {composing && (
              <div className="space-y-2">
                {!composing.title && (
                  <SuggestionChips suggestions={suggestions} onPick={(s) => setComposing({ mode: composing.mode, kind: s.kind, title: s.title })} compact />
                )}
                <TaskComposer
                  key={`${composing.kind ?? ""}|${composing.title ?? ""}`}
                  recordKind="deal"
                  recordId={dealId}
                  today={today}
                  doc={doc}
                  initialKind={composing.kind}
                  initialTitle={composing.title}
                  title={composing.mode === "next" ? tr("¡Hecho! ¿Cuál es el siguiente paso?") : tr("Agendar actividad")}
                  onCancel={() => setComposing(null)}
                  onCreated={() => {
                    setComposing(null);
                    reload();
                  }}
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-(--ink-muted)">
              {done.length > 0 ? (
                <button type="button" onClick={() => setShowDone((s) => !s)} className="font-medium hover:text-(--ink)">
                  {showDone ? tr("Ocultar hechas ({n})", { n: done.length }) : tr("Ver hechas ({n})", { n: done.length })}
                </button>
              ) : (
                <span />
              )}
              {otherOpen > 0 && (
                <Link href={`/crm/deals?deal=${dealId}`} className="font-medium hover:text-(--ink)">
                  {tr(otherOpen === 1 ? "El deal tiene {n} actividad más →" : "El deal tiene {n} actividades más →", { n: otherOpen })}
                </Link>
              )}
            </div>
            {showDone && done.length > 0 && (
              <div className="divide-y divide-(--border-card) overflow-hidden rounded-xl border border-(--border-card)">
                {done.map((i) => (
                  <AgendaRow key={i.id} item={{ ...i, doc: null }} today={today} showRecord={false} />
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function SuggestionChips({
  suggestions,
  onPick,
  onOther,
  compact = false,
}: {
  suggestions: TaskSuggestion[];
  onPick: (s: TaskSuggestion) => void;
  onOther?: () => void;
  compact?: boolean;
}) {
  const tr = useTr(CRM_AGENDA);
  return (
    <div className={cn("flex flex-wrap gap-2", compact ? "" : "mt-3")}>
      {compact && <span className="self-center text-[11px] font-medium text-(--ink-muted)">{tr("Atajos:")}</span>}
      {suggestions.map((s) => (
        <button
          key={s.title}
          type="button"
          onClick={() => onPick(s)}
          className="group flex items-center gap-2 rounded-full border border-(--border-card) bg-white py-1 pl-1 pr-3 text-xs font-medium text-(--ink) shadow-xs transition-all hover:-translate-y-px hover:border-(--ink)/25 hover:shadow-(--shadow-card)"
        >
          <TaskIcon kind={s.kind} className="size-6 rounded-full" />
          {s.title}
        </button>
      ))}
      {onOther && (
        <button
          type="button"
          onClick={onOther}
          className="rounded-full border border-dashed border-(--border-card) px-3 py-1 text-xs font-medium text-(--ink-muted) transition-colors hover:border-(--ink)/30 hover:text-(--ink)"
        >
          {tr("+ Otra actividad")}
        </button>
      )}
    </div>
  );
}
