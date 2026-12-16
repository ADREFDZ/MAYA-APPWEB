"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { Button, Dialog, EmptyState, Field, Select, Textarea, useConfirm, useToast } from "@/components/ui";
import { useLocale, useTr, useTrLoose } from "@/lib/i18n/client";
import { INTL_LOCALE } from "@/lib/i18n";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";
import { monthKey, monthsBetween, nextToClose } from "@/lib/erp/accounting";
import { closePeriod, reopenPeriod, retryPending, setStartPeriod } from "../actions";
import { money, type PeriodRow } from "../shared";

export type PendingRow = { id: string; rule_code: string | null; source_label: string | null; event_date: string; reason: string };
export type MonthStats = { entries: number; total: number };

export function PeriodsView({ start, periods, stats, pending, canSetup, canClose, canReopen }: {
  start: string | null; periods: PeriodRow[]; stats: Record<string, MonthStats>; pending: PendingRow[]; canSetup: boolean; canClose: boolean; canReopen: boolean;
}) {
  const tr = useTr(ERP_ACCOUNTING);
  const tl = useTrLoose(ERP_ACCOUNTING);
  const locale = useLocale();
  const toast = useToast();
  const confirm = useConfirm();
  const [busy, start$] = useTransition();
  const [reopening, setReopening] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const current = monthKey(new Date());
  const closed = useMemo(() => new Set(periods.filter((p) => p.status === "cerrado").map((p) => p.period)), [periods]);
  const byMonth = useMemo(() => new Map(periods.map((p) => [p.period, p])), [periods]);
  const label = (m: string) => {
    const [y, mm] = m.split("-").map(Number);
    const s = new Date(y, mm - 1, 1).toLocaleDateString(INTL_LOCALE[locale], { month: "long", year: "numeric" });
    return s.charAt(0).toUpperCase() + s.slice(1);
  };
  const endLabel = (m: string) => {
    const [y, mm] = m.split("-").map(Number);
    return new Date(y, mm, 0).toLocaleDateString(INTL_LOCALE[locale], { day: "numeric", month: "short" });
  };

  if (!start) return <StartSetup canSetup={canSetup} label={label} />;

  const months = monthsBetween(start, current).reverse();
  const target = nextToClose(start, current, closed);
  const lastClosed = [...closed].filter((m) => m >= start).sort().pop() ?? null;
  const pendingOf = (m: string) => pending.filter((p) => p.event_date.slice(0, 7) === m.slice(0, 7));
  const targetPending = pendingOf(target);
  const targetEnded = target < current;
  const s = stats[target] ?? { entries: 0, total: 0 };

  const close = async () => {
    if (!(await confirm({ title: tr("¿Cerrar {mes}?", { mes: label(target) }), body: tr("Ya no se podrá registrar nada con fecha de ese mes. Un error posterior se corrige en el mes en curso."), confirmLabel: tr("Cerrar el mes"), tone: "warning" }))) return;
    start$(async () => {
      const r = await closePeriod(target);
      if (r.ok) toast.ok(tr("Mes cerrado")); else toast.error(r.error);
    });
  };
  const reopen = () =>
    start$(async () => {
      if (!reopening) return;
      const r = await reopenPeriod(reopening, reason);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Mes reabierto"));
      setReopening(null);
      setReason("");
    });
  const Check = ({ text, tone, value }: { text: string; tone: "ok" | "warning" | "neutral"; value: string }) => (
    <div className="flex items-center justify-between gap-3 border-b border-card-border py-2.5 text-sm last:border-0">
      <span className="text-ink">{text}</span>
      <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${tone === "ok" ? "bg-ok/10 text-ok" : tone === "warning" ? "bg-warning/15 text-warning" : "bg-(--surface-subtle) text-ink-muted"}`}>{value}</span>
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <section className="rounded-2xl border border-card-border bg-white p-5">
          <p className="text-xs text-ink-muted">{targetEnded ? tr("Siguiente mes por cerrar") : tr("Mes en curso")}</p>
          <h2 className="mt-1 text-2xl font-medium text-ink">{label(target)}</h2>
          <p className="text-sm text-ink-muted">
            {targetEnded ? tr("Terminó el {dia}", { dia: endLabel(target) }) : tr("Termina el {dia}", { dia: endLabel(target) })} · {s.entries} {tr("pólizas")} · ${money(s.total)} {tr("en cargos")}
          </p>
          <div className="mt-3">
            <Check text={tr("Movimientos sin póliza")} tone={targetPending.length ? "warning" : "ok"} value={targetPending.length ? tr("{n} por resolver", { n: targetPending.length }) : tr("Ninguno")} />
            <Check text={tr("Pólizas que no cuadran")} tone="ok" value={tr("Ninguna")} />
            <Check text={tr("Cobros sin aplicar · entregas facturadas sin cargar")} tone="neutral" value={tr("Con el bloque de entregas")} />
          </div>
          {canClose && (
            <div className="mt-4 flex items-center justify-end gap-3">
              {!targetEnded && <span className="text-xs text-ink-muted">{tr("Se puede cerrar cuando termine el mes.")}</span>}
              <Button disabled={busy || !targetEnded || targetPending.length > 0} onClick={() => void close()}>{tr("Cerrar el mes")}</Button>
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-card-border bg-white p-5">
          <p className="text-xs text-ink-muted">{tr("Movimientos sin póliza")}</p>
          {pending.length ? (
            <div className="mt-2">
              {pending.map((p) => (
                <div key={p.id} className="flex items-start justify-between gap-3 border-b border-card-border py-2.5 text-sm last:border-0">
                  <span className="min-w-0 text-ink"><span className="tabular-nums text-ink-muted">{p.event_date.slice(8, 10)}/{p.event_date.slice(5, 7)}</span> · {p.source_label ?? "—"}</span>
                  {p.rule_code
                    ? <Link href={`/erp/accounting/reglas?regla=${p.rule_code}`} className="shrink-0 text-xs text-ink-muted hover:text-ink">{tr("Regla")} {p.rule_code} · {tl(p.reason).toLowerCase()} ›</Link>
                    : <span className="shrink-0 text-xs text-ink-muted">{tl(p.reason)}</span>}
                </div>
              ))}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-ink-muted">{tr("Cuando Marco valide las reglas, genera aquí sus pólizas con los datos guardados.")}</p>
                {canSetup && <RetryButton />}
              </div>
            </div>
          ) : <p className="mt-3 text-sm text-ok">{tr("No hay movimientos pendientes de póliza.")}</p>}
        </section>
      </div>

      <section className="overflow-hidden rounded-2xl border border-card-border bg-white">
        <div className="grid grid-cols-[minmax(0,1.2fr)_110px_minmax(0,1.6fr)_auto] gap-3 border-b border-card-border px-5 py-2.5 text-xs text-ink-muted">
          <span>{tr("Mes")}</span><span>{tr("Estado")}</span><span>{tr("Pólizas")}</span><span />
        </div>
        {months.map((m) => {
          const p = byMonth.get(m);
          const isClosed = closed.has(m);
          const st = stats[m] ?? { entries: 0, total: 0 };
          return (
            <div key={m} className="grid grid-cols-[minmax(0,1.2fr)_110px_minmax(0,1.6fr)_auto] items-center gap-3 border-b border-card-border px-5 py-3 text-sm last:border-0">
              <span className="font-semibold text-ink">{label(m)}</span>
              <span><span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${isClosed ? "bg-(--surface-subtle) text-ink-muted" : m === current ? "bg-ok/10 text-ok" : "bg-warning/15 text-warning"}`}>{isClosed ? tr("Cerrado") : m === current ? tr("En curso") : tr("Por cerrar")}</span></span>
              <span className="min-w-0 text-ink-muted">{st.entries} {tr("pólizas")} · ${money(st.total)}{p?.reopen_reason && !isClosed ? ` · ${tr("Reabierto:")} ${p.reopen_reason}` : ""}</span>
              <span className="flex justify-end gap-3 text-xs">
                <Link href={`/erp/accounting/polizas?mes=${m}`} className="text-ink-muted hover:text-ink">{tr("Ver pólizas")} ›</Link>
                {isClosed && m === lastClosed && canReopen && <button type="button" className="text-ink-muted hover:text-ink" onClick={() => setReopening(m)}>{tr("Reabrir")}</button>}
              </span>
            </div>
          );
        })}
        <p className="border-t border-card-border px-5 py-3 text-xs text-ink-muted">{tr("Antes de {mes}, la contabilidad oficial está en CONTPAQi.", { mes: label(start).toLowerCase() })}</p>
      </section>

      {reopening && (
        <Dialog open onClose={() => setReopening(null)} title={tr("Reabrir {mes}", { mes: label(reopening) })} description={tr("Queda en la bitácora con tu nombre y el motivo.")}
          footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setReopening(null)}>{tr("Cancelar")}</Button><Button disabled={busy || reason.trim().length < 10} onClick={reopen}>{tr("Reabrir")}</Button></div>}>
          <Field label={tr("Motivo *")} htmlFor="reopen-reason" hint={tr("Mínimo 10 caracteres.")}><Textarea id="reopen-reason" rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </Dialog>
      )}
    </div>
  );
}

function StartSetup({ canSetup, label }: { canSetup: boolean; label: (m: string) => string }) {
  const tr = useTr(ERP_ACCOUNTING);
  const toast = useToast();
  const [busy, start] = useTransition();
  const now = new Date();
  const options = Array.from({ length: 18 }, (_, i) => monthKey(new Date(now.getFullYear(), now.getMonth() - 12 + i, 1)));
  const [value, setValue] = useState(monthKey(new Date(now.getFullYear() + (now.getMonth() === 11 ? 1 : 0), (now.getMonth() + 1) % 12, 1)));
  const save = () =>
    start(async () => {
      const r = await setStartPeriod(value);
      if (r.ok) toast.ok(tr("Mes de arranque guardado")); else toast.error(r.error);
    });
  return (
    <EmptyState
      title={tr("Falta el mes de arranque")}
      description={tr("Desde ese mes la contabilidad se lleva en MAYA Systems; antes sigue en CONTPAQi. Lo define el contador y ya no cambia cuando se cierra el primer mes.")}
      action={canSetup ? (
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Select aria-label={tr("Mes de arranque")} value={value} onChange={(e) => setValue(e.target.value)} className="h-10 w-52">
            {options.map((m) => <option key={m} value={m}>{label(m)}</option>)}
          </Select>
          <Button disabled={busy} onClick={save}>{tr("Guardar arranque")}</Button>
        </div>
      ) : undefined}
    />
  );
}

function RetryButton() {
  const tr = useTr(ERP_ACCOUNTING);
  const toast = useToast();
  const [busy, start] = useTransition();
  const run = () =>
    start(async () => {
      const r = await retryPending();
      if (!r.ok) return void toast.error(r.error);
      const { posted = 0, left = 0 } = r.data ?? {};
      if (posted) toast.ok(tr("{n} pólizas generadas", { n: posted }));
      else toast.info(tr("Ninguna se pudo generar todavía: revisa que sus reglas estén validadas."));
      if (posted && left) toast.info(tr("{n} siguen pendientes", { n: left }));
    });
  return <Button size="sm" variant="secondary" disabled={busy} onClick={run}>{busy ? tr("Generando…") : tr("Generar pólizas pendientes")}</Button>;
}
