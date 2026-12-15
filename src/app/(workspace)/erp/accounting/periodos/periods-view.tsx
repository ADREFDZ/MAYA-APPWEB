"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Badge, Button, Dialog, Field, Textarea, useConfirm, useToast } from "@/components/ui";
import { useLocale, useTr, useTrLoose } from "@/lib/i18n/client";
import { INTL_LOCALE } from "@/lib/i18n";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";
import { monthKey } from "@/lib/erp/accounting";
import { closePeriod, reopenPeriod } from "../actions";
import type { PeriodRow } from "../shared";

export type PendingRow = { id: string; rule_code: string | null; source_label: string | null; event_date: string; reason: string };

export function PeriodsView({ months, periods, counts, pending, canClose, canReopen }: {
  months: string[]; periods: PeriodRow[]; counts: Record<string, number>; pending: PendingRow[]; canClose: boolean; canReopen: boolean;
}) {
  const tr = useTr(ERP_ACCOUNTING);
  const tl = useTrLoose(ERP_ACCOUNTING);
  const locale = useLocale();
  const toast = useToast();
  const confirm = useConfirm();
  const [busy, start] = useTransition();
  const [reopening, setReopening] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const current = monthKey(new Date());
  const byMonth = new Map(periods.map((p) => [p.period, p]));
  const label = (m: string) => {
    const [y, mm] = m.split("-").map(Number);
    const s = new Date(y, mm - 1, 1).toLocaleDateString(INTL_LOCALE[locale], { month: "long", year: "numeric" });
    return s.charAt(0).toUpperCase() + s.slice(1);
  };
  const pendingOf = (m: string) => pending.filter((p) => p.event_date.slice(0, 7) === m.slice(0, 7));

  const close = async (m: string) => {
    if (!(await confirm({ title: tr("¿Cerrar {mes}?", { mes: label(m) }), body: tr("Ya no se podrá registrar nada con fecha de ese mes. Un error posterior se corrige en el mes en curso."), confirmLabel: tr("Cerrar el mes"), tone: "warning" }))) return;
    start(async () => {
      const r = await closePeriod(m);
      if (r.ok) toast.ok(tr("Mes cerrado")); else toast.error(r.error);
    });
  };
  const reopen = () =>
    start(async () => {
      if (!reopening) return;
      const r = await reopenPeriod(reopening, reason);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Mes reabierto"));
      setReopening(null);
      setReason("");
    });

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {months.map((m) => {
          const p = byMonth.get(m);
          const closed = p?.status === "cerrado";
          const pend = pendingOf(m).length;
          const ended = m < current;
          return (
            <div key={m} className={`rounded-2xl border bg-white p-4 ${closed ? "border-card-border" : pend ? "border-warning/40" : "border-card-border"}`}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-medium text-ink">{label(m)}</p>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    <Link href={`/erp/accounting/polizas?mes=${m}`} className="hover:underline">{counts[m] ?? 0} {tr("pólizas")}</Link>
                    {pend > 0 && <> · <span className="text-warning">{pend} {tr("sin póliza")}</span></>}
                  </p>
                </div>
                <Badge tone={closed ? "neutral" : "ok"}>{closed ? tr("Cerrado") : m === current ? tr("En curso") : tr("Abierto")}</Badge>
              </div>
              {p?.reopen_reason && !closed && <p className="mt-2 text-xs text-ink-muted">{tr("Reabierto:")} {p.reopen_reason}</p>}
              <div className="mt-3 flex justify-end">
                {closed
                  ? canReopen && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setReopening(m)}>{tr("Reabrir")}</Button>
                  : canClose && ended && <Button size="sm" variant="secondary" disabled={busy || pend > 0} onClick={() => void close(m)}>{pend > 0 ? tr("Resolver pendientes primero") : tr("Cerrar el mes")}</Button>}
              </div>
            </div>
          );
        })}
      </div>

      <section className="rounded-2xl border border-card-border bg-white p-5">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">{tr("Movimientos sin póliza")}</h2>
        <p className="mt-1 text-sm text-ink-muted">{tr("Se quedaron aquí porque su regla todavía no está validada. Se resuelven antes de cerrar el mes.")}</p>
        {pending.length ? (
          <table className="mt-3 w-full text-sm">
            <thead><tr className="border-b border-card-border text-left text-xs text-ink-muted"><th className="py-2 pr-3 font-medium">{tr("Fecha")}</th><th className="py-2 pr-3 font-medium">{tr("Movimiento")}</th><th className="py-2 pr-3 font-medium">{tr("Regla")}</th><th className="py-2 font-medium">{tr("Por qué")}</th></tr></thead>
            <tbody>
              {pending.map((p) => (
                <tr key={p.id} className="border-b border-card-border last:border-0">
                  <td className="py-2 pr-3 tabular-nums text-ink-muted">{p.event_date}</td>
                  <td className="py-2 pr-3 text-ink">{p.source_label ?? "—"}</td>
                  <td className="py-2 pr-3">{p.rule_code ? <Link href={`/erp/accounting/reglas?regla=${p.rule_code}`} className="hover:underline">{p.rule_code}</Link> : "—"}</td>
                  <td className="py-2 text-ink-muted">{tl(p.reason)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="mt-3 text-sm text-ok">{tr("No hay movimientos pendientes de póliza.")}</p>}
        <p className="mt-4 text-xs text-ink-muted">{tr("Las demás revisiones antes del cierre (cobros sin aplicar, entregas facturadas sin cargar, anticipos casi agotados) llegan con el bloque de entregas.")}</p>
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
