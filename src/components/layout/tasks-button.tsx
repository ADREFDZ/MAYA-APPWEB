"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Popover, cn } from "@/components/ui";
import { useRealtime } from "@/lib/realtime";
import { useTr } from "@/lib/i18n/client";
import { TASKS } from "@/lib/i18n/phrases/tasks";
import { daysFrom, sortPending, todayMx, type PendingItem } from "@/lib/tasks";
import { loadMyOpen } from "@/app/(workspace)/pendientes/actions";
import { DueBadge } from "@/components/tasks/task-ui";
import { HEADER_BTN } from "./header-btn";
import { Icon } from "./icons";

/** «Mis pendientes» en la barra superior (ADR-119): cuántos tengo abiertos (rojo si hay vencidos) y los más urgentes. */
export function TasksButton({ initial, userId }: { initial: PendingItem[]; userId: string }) {
  const tr = useTr(TASKS);
  const [items, setItems] = useState(initial);
  useEffect(() => setItems(initial), [initial]);
  const reload = useCallback(() => {
    loadMyOpen().then(setItems).catch(() => {});
  }, []);
  useRealtime([`user:${userId}:tasks`, `crm:tasks:owner:${userId}`], reload, { onResync: reload });

  const today = todayMx();
  const open = [...items].sort(sortPending);
  const overdue = open.filter((p) => daysFrom(p.due_date, today) < 0).length;
  const due = open.filter((p) => daysFrom(p.due_date, today) <= 0).length;
  const label = open.length ? tr("Mis pendientes: {n} abiertos", { n: open.length }) : tr("Mis pendientes");

  return (
    <Popover
      label={label}
      align="right"
      className="w-[360px] max-w-[calc(100vw-24px)] p-0"
      trigger={(isOpen) => (
        <span className={cn(HEADER_BTN, isOpen && "text-(--ink)")}>
          <Icon name="tasks" className="size-[18px]" />
          {due > 0 && (
            <span className={cn("absolute -right-0.5 -top-0.5 flex min-w-4 items-center justify-center rounded-full px-1 text-xs font-semibold !text-white", overdue ? "bg-danger" : "bg-warning")}>
              {due > 9 ? "9+" : due}
            </span>
          )}
        </span>
      )}
    >
      {(close) => (
        <div>
          <div className="flex items-baseline justify-between gap-3 border-b border-(--border-card) px-4 py-3">
            <span className="font-medium text-(--ink)">{tr("Mis pendientes")}</span>
            <span className="text-xs text-(--ink-muted)">
              {overdue ? tr("{n} vencidos", { n: overdue }) : open.length ? tr("{n} abiertos", { n: open.length }) : tr("Al día")}
            </span>
          </div>
          {open.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-(--ink-muted)">{tr("No tienes pendientes abiertos.")}</p>
          ) : (
            <ul className="max-h-[360px] divide-y divide-(--border-card) overflow-y-auto">
              {open.slice(0, 5).map((p) => (
                <li key={`${p.source}-${p.id}`}>
                  <Link href={p.href} onClick={close} className="flex items-start gap-3 px-4 py-3 hover:bg-(--surface-subtle)">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-(--ink)">{p.title}</span>
                      <span className="block truncate text-xs text-(--ink-muted)">{p.doc_label}</span>
                    </span>
                    <DueBadge item={p} today={today} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <Link href="/pendientes" onClick={close} className="block border-t border-(--border-card) px-4 py-3 text-center text-sm font-medium text-(--ink) hover:bg-(--surface-subtle)">
            {open.length > 5 ? tr("Ver los {n}", { n: open.length }) : tr("Ver todos")}
          </Link>
        </div>
      )}
    </Popover>
  );
}
