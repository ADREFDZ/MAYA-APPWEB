"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, MenuItem, MoreMenu, Notice, cn, useConfirm, useToast } from "@/components/ui";
import { useRealtime } from "@/lib/realtime";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { TASKS } from "@/lib/i18n/phrases/tasks";
import { daysFrom, isPaymentTask, sortPending, todayMx, type PendingItem, type TaskDocType } from "@/lib/tasks";
import { cancelTask, listDocTasks, reopenTask } from "@/app/(workspace)/pendientes/actions";
import { CompleteDialog, DueBadge, PostponeDialog, TaskComposer, kindLabel, usePeople } from "./task-ui";

const CARD = "min-w-0 rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)";

/**
 * Pendientes de un documento (OC, SIPL, pedido, cliente o proveedor), ADR-119.
 * Si se llega desde «Mis pendientes» o un aviso (`?pendiente=<id>`), baja hasta aquí, resalta el pendiente
 * y muestra arriba «Tu pendiente» con el botón para hacerlo.
 */
export function DocTasksCard({
  docType,
  docId,
  docLabel,
  userId,
  seesAll = false,
  initial,
  focusId,
  canCreate = true,
  className,
}: {
  docType: TaskDocType;
  docId: string;
  docLabel: string;
  userId: string;
  seesAll?: boolean;
  initial: PendingItem[];
  focusId?: string | null;
  canCreate?: boolean;
  className?: string;
}) {
  const tr = useTr(TASKS);
  const tl = useTrLoose(TASKS);
  const toast = useToast();
  const confirm = useConfirm();
  const people = usePeople();
  const names = useMemo(() => Object.fromEntries(people.map((p) => [p.id, p.name])), [people]);
  const [items, setItems] = useState(initial);
  const [composing, setComposing] = useState(false);
  const [completing, setCompleting] = useState<PendingItem | null>(null);
  const [postponing, setPostponing] = useState<PendingItem | null>(null);
  const [showDone, setShowDone] = useState(false);
  const ref = useRef<HTMLElement>(null);
  const today = todayMx();
  useEffect(() => setItems(initial), [initial]);

  const reload = useCallback(() => {
    listDocTasks(docType, docId).then(setItems).catch(() => {});
  }, [docType, docId]);
  // Tiempo real: cualquier cambio en mis pendientes (o los que sigo) vuelve a pedir los de este documento.
  useRealtime([`user:${userId}:tasks`], reload, { onResync: reload });

  const focus = focusId ? items.find((x) => x.id === focusId) ?? null : null;
  useEffect(() => {
    if (focusId && ref.current) ref.current.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [focusId]);

  const open = items.filter((x) => x.status === "abierta").sort(sortPending);
  const closed = items.filter((x) => x.status !== "abierta");
  const canChange = (x: PendingItem) => !isPaymentTask(x) && (x.assignee_id === userId || x.created_by === userId || seesAll);
  const canCancel = (x: PendingItem) => x.created_by === userId || seesAll;

  const cancel = async (x: PendingItem) => {
    const ok = await confirm({ title: tr("¿Cancelar este pendiente?"), body: x.title, confirmLabel: tr("Cancelar pendiente"), cancelLabel: tr("Regresar"), tone: "danger" });
    if (!ok) return;
    const r = await cancelTask(x.id);
    if (!r.ok) return void toast.error(r.error);
    toast.ok(tr("Pendiente cancelado"));
    reload();
  };
  const reopen = async (x: PendingItem) => {
    const r = await reopenTask(x.id);
    if (!r.ok) return void toast.error(r.error);
    reload();
  };

  const row = (x: PendingItem) => {
    const hl = x.id === focusId;
    const who = names[x.assignee_id ?? ""] ?? "—";
    return (
      <li key={x.id} className={cn("flex items-start gap-3 py-3", hl && "-mx-3 rounded-xl bg-warning/10 px-3 ring-2 ring-warning/40", x.status !== "abierta" && "opacity-70")}>
        <div className="min-w-0 flex-1">
          <div className="text-xs text-(--ink-muted)">{tl(kindLabel(x.kind))} · {tr("Para {who}", { who })}</div>
          <div className={cn("font-medium text-(--ink)", x.status === "cancelada" && "line-through")}>{x.title}</div>
          {x.notes && <div className="whitespace-pre-line text-xs text-(--ink-muted)">{x.notes}</div>}
          {x.done_note && <div className="text-xs text-(--ink-muted)">«{x.done_note}»</div>}
          {x.followers.length > 0 && <div className="text-xs text-(--ink-muted)">{tr("Siguen: {list}", { list: x.followers.map((f) => names[f] ?? "—").join(", ") })}</div>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <DueBadge item={x} today={today} />
          {canChange(x) && (
            <MoreMenu quiet label={tr("Opciones del pendiente")}>
              {(close) => (
                <>
                  {x.status === "abierta" && <MenuItem onClick={() => { close(); setCompleting(x); }}>{tr("Marcar hecho")}</MenuItem>}
                  {x.status === "abierta" && <MenuItem onClick={() => { close(); setPostponing(x); }}>{tr("Posponer")}</MenuItem>}
                  {x.status === "hecha" && <MenuItem onClick={() => { close(); void reopen(x); }}>{tr("Reabrir")}</MenuItem>}
                  {x.status === "abierta" && canCancel(x) && <MenuItem tone="danger" onClick={() => { close(); void cancel(x); }}>{tr("Cancelar pendiente")}</MenuItem>}
                </>
              )}
            </MoreMenu>
          )}
        </div>
      </li>
    );
  };

  const focusTone = focus && focus.status === "abierta" ? (daysFrom(focus.due_date, today) < 0 ? "danger" : daysFrom(focus.due_date, today) === 0 ? "warning" : "info") : "ok";
  return (
    <section ref={ref} id="pendientes" className={cn(CARD, "scroll-mt-24 space-y-3 px-5 pb-4 pt-4", className)}>
      {focus && (
        <Notice
          tone={focusTone}
          title={focus.status === "abierta" ? tr("Tu pendiente: {t}", { t: focus.title }) : focus.status === "hecha" ? tr("Este pendiente ya está hecho") : tr("Este pendiente se canceló")}
          action={
            focus.status === "abierta" && canChange(focus) ? (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => setCompleting(focus)}>{tr("Marcar hecho")}</Button>
                <Button size="sm" variant="secondary" onClick={() => setPostponing(focus)}>{tr("Posponer")}</Button>
              </div>
            ) : undefined
          }
        >
          {isPaymentTask(focus) && focus.status === "abierta"
            ? tr("Regístralo con el botón de «Pagos programados» en este documento; el pendiente se cierra solo.")
            : [focus.created_by && focus.created_by !== userId && names[focus.created_by] ? tr("Lo asignó {who}", { who: names[focus.created_by] }) : null, focus.notes].filter(Boolean).join(" · ")}
        </Notice>
      )}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-medium text-(--ink)">{open.length ? tr("Pendientes ({n})", { n: open.length }) : tr("Pendientes")}</h2>
          <p className="mt-0.5 text-xs text-(--ink-muted)">{tr("Lo que alguien tiene que hacer con este documento. Le llega a su bandeja «Mis pendientes».")}</p>
        </div>
        {canCreate && <Button size="sm" variant="secondary" onClick={() => setComposing(true)}>{tr("+ Pendiente")}</Button>}
      </div>
      {open.length === 0 && !(showDone && closed.length) && !closed.some((x) => x.id === focusId) ? (
        <p className="py-2 text-sm text-(--ink-muted)">
          {closed.length ? tr("Sin pendientes abiertos.") : tr("Sin pendientes. Asigna uno cuando alguien tenga que hacer algo con este documento.")}
        </p>
      ) : (
        <ul className="divide-y divide-(--border-card) border-t border-(--border-card)">
          {open.map(row)}
          {(showDone || closed.some((x) => x.id === focusId)) && closed.map(row)}
        </ul>
      )}
      {closed.length > 0 && !closed.some((x) => x.id === focusId) && (
        <button type="button" onClick={() => setShowDone((s) => !s)} className="text-xs font-medium text-(--ink-muted) underline underline-offset-4 hover:text-(--ink)">
          {showDone ? tr("Ocultar los cerrados") : tr("Ver cerrados ({n})", { n: closed.length })}
        </button>
      )}
      {composing && <TaskComposer doc={{ type: docType, id: docId, label: docLabel }} onClose={() => setComposing(false)} onCreated={(t) => { setItems((xs) => [{ ...t, created_by: userId }, ...xs.filter((x) => x.id !== t.id)]); reload(); }} />}
      {completing && <CompleteDialog item={completing} onClose={() => setCompleting(null)} onDone={reload} />}
      {postponing && <PostponeDialog item={postponing} onClose={() => setPostponing(null)} onDone={reload} />}
    </section>
  );
}
