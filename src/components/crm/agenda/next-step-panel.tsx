"use client";

import { useEffect, useState } from "react";
import { Button, Notice } from "@/components/ui";
import type { AgendaItem } from "@/lib/crm/agenda";
import { listRecordTasks } from "@/app/(workspace)/crm/agenda-actions";
import { AgendaRow } from "./agenda-row";
import { TaskComposer } from "./task-parts";
import { useTr } from "@/lib/i18n/client";
import { CRM_AGENDA } from "@/lib/i18n/phrases/crm-agenda";

/** En el detalle del lead o deal: el próximo paso, como en Pipedrive. */
export function NextStepPanel({ recordKind, recordId, today, canEdit, onChange }: { recordKind: "lead" | "deal"; recordId: string; today: string; canEdit: boolean; onChange?: () => void }) {
  const tr = useTr(CRM_AGENDA);
  const [items, setItems] = useState<AgendaItem[] | null>(null);
  const [composing, setComposing] = useState<null | "new" | "next">(null);
  const [showDone, setShowDone] = useState(false);

  const reload = () => void listRecordTasks(recordKind, recordId).then(setItems);
  useEffect(reload, [recordKind, recordId]);

  const open = (items ?? []).filter((i) => !i.done_at);
  const done = (items ?? []).filter((i) => i.done_at);

  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-xs font-medium uppercase tracking-wider text-(--ink-muted)">{tr("Próximo paso")}</h3>
        {canEdit && !composing && open.length > 0 && (
          <Button size="sm" variant="secondary" onClick={() => setComposing("new")}>
            {tr("+ Agendar")}
          </Button>
        )}
      </div>
      {items === null ? (
        <div className="h-12 animate-pulse rounded-xl bg-(--surface-subtle)" />
      ) : (
        <div className="space-y-2">
          {open.length > 0 && (
            <div className="divide-y divide-(--border-card) overflow-hidden rounded-xl border border-(--border-card) bg-white">
              {open.map((i) => (
                <AgendaRow
                  key={i.id}
                  item={i}
                  today={today}
                  showRecord={false}
                  onChanged={() => {
                    reload();
                    onChange?.();
                  }}
                  onDone={() => canEdit && setComposing("next")}
                />
              ))}
            </div>
          )}
          {open.length === 0 && !composing && (
            <Notice
              tone="warning"
              title={tr("Sin próximo paso")}
              action={
                canEdit ? (
                  <Button size="sm" onClick={() => setComposing("new")}>
                    {tr("Agendar")}
                  </Button>
                ) : undefined
              }
            >
              {tr("Agenda cuándo y cómo vas a contactarlo.")}
            </Notice>
          )}
          {composing && (
            <TaskComposer
              recordKind={recordKind}
              recordId={recordId}
              today={today}
              title={composing === "next" ? tr("¡Hecho! ¿Cuál es el siguiente paso?") : undefined}
              onCancel={() => setComposing(null)}
              onCreated={() => {
                setComposing(null);
                reload();
                onChange?.();
              }}
            />
          )}
          {done.length > 0 && (
            <button type="button" onClick={() => setShowDone((s) => !s)} className="text-[11px] font-medium text-(--ink-muted) hover:text-(--ink)">
              {showDone ? tr("Ocultar hechas ({n})", { n: done.length }) : tr("Ver hechas ({n})", { n: done.length })}
            </button>
          )}
          {showDone && done.length > 0 && (
            <div className="divide-y divide-(--border-card) overflow-hidden rounded-xl border border-(--border-card)">
              {done.map((i) => (
                <AgendaRow key={i.id} item={i} today={today} showRecord={false} />
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
