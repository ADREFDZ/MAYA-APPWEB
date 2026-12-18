"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Button, EmptyState, Kpi, PageHeader, SegmentedControl, Select, cn } from "@/components/ui";
import { useRealtime } from "@/lib/realtime";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { TASKS } from "@/lib/i18n/phrases/tasks";
import { TASK_KINDS, bucketOf, isPaymentTask, inView, sortPending, todayMx, type Bucket, type PendingItem, type PendingView as View } from "@/lib/tasks";
import { CompleteDialog, DueBadge, PostponeDialog, kindLabel, usePeople } from "@/components/tasks/task-ui";
import { loadPending } from "./actions";

const BUCKETS: { key: Bucket; label: string }[] = [
  { key: "vencido", label: "Vencidos" },
  { key: "hoy", label: "Hoy" },
  { key: "semana", label: "Próximos 7 días" },
  { key: "despues", label: "Más adelante" },
];
const CARD = "min-w-0 rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)";

export function PendingView({ items: initial, userId, seesAll }: { items: PendingItem[]; userId: string; seesAll: boolean }) {
  const tr = useTr(TASKS);
  const tl = useTrLoose(TASKS);
  const people = usePeople();
  const names = useMemo(() => Object.fromEntries(people.map((p) => [p.id, p.name])), [people]);
  const [items, setItems] = useState(initial);
  const [view, setView] = useState<View>("mios");
  const [kind, setKind] = useState("todos");
  const [completing, setCompleting] = useState<PendingItem | null>(null);
  const [postponing, setPostponing] = useState<PendingItem | null>(null);
  useEffect(() => setItems(initial), [initial]);

  const reload = useCallback(() => {
    loadPending().then((r) => setItems(r.items)).catch(() => {});
  }, []);
  useRealtime([`user:${userId}:tasks`, `crm:tasks:owner:${userId}`], reload, { onResync: reload });

  const today = todayMx();
  const mine = items.filter((p) => inView(p, "mios", userId));
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const kpi = {
    overdue: mine.filter((p) => bucketOf(p.due_date, today) === "vencido").length,
    today: mine.filter((p) => bucketOf(p.due_date, today) === "hoy").length,
    week: mine.filter((p) => bucketOf(p.due_date, today) === "semana").length,
    done: items.filter((p) => p.status === "hecha" && p.assignee_id === userId && (p.done_at ?? "") >= weekAgo).length,
  };

  const tabs: { value: View; label: string }[] = [
    { value: "mios", label: tr("Asignados a mí") },
    { value: "creados", label: tr("Creados por mí") },
    { value: "sigo", label: tr("Los que sigo") },
    { value: "hechos", label: tr("Hechos") },
    ...(seesAll ? [{ value: "todos" as View, label: tr("Todos") }] : []),
  ];
  const count = (v: View) => items.filter((p) => inView(p, v, userId)).length;
  const shown = items.filter((p) => inView(p, view, userId) && (kind === "todos" || p.kind === kind));
  const canAct = (p: PendingItem) => p.source === "task" && !isPaymentTask(p) && p.status === "abierta" && (p.assignee_id === userId || p.created_by === userId || seesAll);

  const row = (p: PendingItem) => {
    const who = view === "mios" ? (p.created_by && p.created_by !== userId ? tr("Te lo asignó {who}", { who: names[p.created_by] ?? "—" }) : null) : tr("Para {who}", { who: names[p.assignee_id ?? ""] ?? "—" });
    return (
      <li key={`${p.source}-${p.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5 hover:bg-(--surface-subtle)/60">
        <Link href={p.href} className="min-w-0 flex-1">
          <span className="block text-xs text-(--ink-muted)">
            {tl(kindLabel(p.kind))}
            {p.source === "crm" && ` · ${tr("Agenda del CRM")}`}
          </span>
          <span className="block font-medium text-(--ink)">{p.title}</span>
          <span className="block truncate text-xs text-(--ink-muted)">{[p.doc_label, who].filter(Boolean).join(" · ")}</span>
          {p.status === "hecha" && p.done_note && <span className="block text-xs text-(--ink-muted)">«{p.done_note}»</span>}
        </Link>
        <div className="flex shrink-0 items-center gap-2">
          <DueBadge item={p} today={today} />
          {canAct(p) && (
            <>
              <Button size="sm" variant="ghost" onClick={() => setPostponing(p)}>{tr("Posponer")}</Button>
              <Button size="sm" variant="secondary" onClick={() => setCompleting(p)}>{tr("Marcar hecho")}</Button>
            </>
          )}
          {!canAct(p) && p.status === "abierta" && (
            <Link href={p.href} className="text-sm font-medium text-(--ink) underline underline-offset-4">{tr("Abrir")}</Link>
          )}
        </div>
      </li>
    );
  };

  const list = shown.sort(sortPending);
  const done = view === "hechos" ? [...shown].sort((a, b) => (b.done_at ?? "").localeCompare(a.done_at ?? "")) : [];

  return (
    <div className="space-y-5">
      <PageHeader
        title={tr("Mis pendientes")}
        lead={tr("Lo que te asignan en órdenes de compra, SIPL, pedidos, clientes y proveedores, más tu Agenda del CRM. Toca uno para ir directo a hacerlo.")}
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label={tr("Vencidos")} value={kpi.overdue} attention={kpi.overdue > 0} context={kpi.overdue ? tr("Ponte al día con estos primero") : tr("Nada vencido")} />
        <Kpi label={tr("Hoy")} value={kpi.today} />
        <Kpi label={tr("Próximos 7 días")} value={kpi.week} />
        <Kpi label={tr("Hechos esta semana")} value={kpi.done} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl label={tr("Qué pendientes ver")} value={view} onChange={setView} options={tabs.map((t) => ({ ...t, count: t.value === "hechos" ? undefined : count(t.value) }))} />
        <Select aria-label={tr("Tipo")} value={kind} onChange={(e) => setKind(e.target.value)} className="w-44">
          <option value="todos">{tr("Todos los tipos")}</option>
          {[...TASK_KINDS, "pago"].map((k) => <option key={k} value={k}>{tl(kindLabel(k))}</option>)}
        </Select>
      </div>

      {shown.length === 0 ? (
        <section className={CARD}>
          <EmptyState
            variant="empty"
            title={view === "mios" ? tr("Estás al día") : view === "hechos" ? tr("Aún no hay pendientes hechos") : tr("No hay pendientes aquí")}
            description={tr("Para asignar uno, abre la orden de compra, SIPL, pedido, cliente o proveedor y usa «+ Pendiente».")}
          />
        </section>
      ) : view === "hechos" ? (
        <section className={CARD}>
          <ul className="divide-y divide-(--border-card)">{done.map(row)}</ul>
        </section>
      ) : (
        BUCKETS.map((b) => {
          const rows = list.filter((p) => bucketOf(p.due_date, today) === b.key);
          if (!rows.length) return null;
          return (
            <section key={b.key} className={CARD}>
              <h2 className={cn("flex items-center gap-2 border-b border-(--border-card) px-5 py-3 text-sm font-medium", b.key === "vencido" ? "text-danger" : "text-(--ink)")}>
                {tl(b.label)}
                <span className="font-normal text-(--ink-muted)">{rows.length}</span>
              </h2>
              <ul className="divide-y divide-(--border-card)">{rows.map(row)}</ul>
            </section>
          );
        })
      )}
      {completing && <CompleteDialog item={completing} onClose={() => setCompleting(null)} onDone={reload} />}
      {postponing && <PostponeDialog item={postponing} onClose={() => setPostponing(null)} onDone={reload} />}
    </div>
  );
}
