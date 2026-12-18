"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, ButtonLink, MenuItem, MoreMenu, cn } from "@/components/ui";
import { useRealtime } from "@/lib/realtime";
import { useTr } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import { scheduleTotals, type ScheduledPayment } from "@/lib/erp/scheduled-payments";
import { daysFrom, todayMx } from "@/lib/tasks";
import { money } from "../sales/shared";
import { fmtDate } from "./shared";
import { listDocScheduled } from "../accounting/pagos-programados/actions";
import { CancelScheduledDialog, EditScheduledDialog, ScheduleDialog, payHref, usePayers, type ScheduleDoc } from "./scheduled-payments-ui";

const CARD = "min-w-0 rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)";

/** Estado de un pago programado para su etiqueta: pagado, vencido, hoy, mañana o la fecha. */
export function ScheduledBadge({ s, today = todayMx() }: { s: ScheduledPayment; today?: string }) {
  const tr = useTr(ERP_PURCHASES);
  if (s.status === "pagado") return <Badge tone="ok">{s.supplier_payments?.folio ? tr("Pagado · {f}", { f: s.supplier_payments.folio }) : tr("Pagado")}</Badge>;
  if (s.status === "cancelado") return <Badge tone="neutral">{tr("Cancelado")}</Badge>;
  const d = daysFrom(s.due_date, today);
  if (d < 0) return <Badge tone="danger">{tr("Vencido · {f}", { f: fmtDate(s.due_date) })}</Badge>;
  if (d === 0) return <Badge tone="warning">{tr("Hoy")}</Badge>;
  if (d === 1) return <Badge tone="warning">{tr("Mañana")}</Badge>;
  return <Badge tone={d <= 7 ? "info" : "neutral"}>{fmtDate(s.due_date)}</Badge>;
}

/**
 * «Pagos programados» de una OC o SIPL (ADR-120): cuándo y cuánto se le paga al proveedor, quién paga y si ya se pagó.
 * El botón negro registra el siguiente pago; al registrarlo, el pago programado y su pendiente se cierran solos.
 */
export function ScheduledPaymentsCard({ doc, initial, canManage, canPay, open }: { doc: ScheduleDoc; initial: ScheduledPayment[]; canManage: boolean; canPay: boolean; open: boolean }) {
  const tr = useTr(ERP_PURCHASES);
  const payers = usePayers();
  const names = Object.fromEntries(payers.map((p) => [p.id, p.name]));
  const [rows, setRows] = useState(initial);
  const [scheduling, setScheduling] = useState(false);
  const [editing, setEditing] = useState<ScheduledPayment | null>(null);
  const [cancelling, setCancelling] = useState<ScheduledPayment | null>(null);
  const [showCancelled, setShowCancelled] = useState(false);
  useEffect(() => setRows(initial), [initial]);
  const reload = useCallback(() => {
    listDocScheduled(doc.type, doc.id).then(setRows).catch(() => {});
  }, [doc.type, doc.id]);
  useRealtime(["erp:purchasing:all"], ({ table }) => {
    if (table === "scheduled_payments" || table === "supplier_payments") reload();
  }, { onResync: reload });

  const today = todayMx();
  const t = scheduleTotals(rows, doc.total);
  const live = rows.filter((r) => r.status !== "cancelado");
  const cancelled = rows.filter((r) => r.status === "cancelado");
  const next = live.find((r) => r.status === "programado");
  const shown = showCancelled ? [...live, ...cancelled] : live;
  const pct = (n: number) => (doc.total > 0 ? `${Math.round((n / doc.total) * 1000) / 10}%` : money(n, doc.currency));

  return (
    <section className={cn(CARD, "space-y-3 px-5 pb-5 pt-4 text-sm")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-medium text-(--ink)">{tr("Pagos programados")}</h2>
          <p className="mt-0.5 text-xs text-(--ink-muted)">{tr("Cuándo y cuánto se le paga al proveedor. A quien paga le llega como pendiente.")}</p>
        </div>
        {canManage && open && (
          <Button size="sm" variant="secondary" onClick={() => setScheduling(true)}>{live.length ? tr("+ Programar pago") : tr("+ Programar pagos")}</Button>
        )}
      </div>
      {doc.terms && <p className="text-xs text-(--ink-muted)">{tr("Condiciones del documento:")} <span className="text-(--ink)">{doc.terms}</span></p>}
      {shown.length ? (
        <ul className="divide-y divide-(--border-card) rounded-xl border border-(--border-card)">
          {shown.map((s) => (
            <li key={s.id} className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5", s.status === "cancelado" && "opacity-60")}>
              <div className="min-w-0 flex-1">
                <div className={cn("font-medium text-(--ink)", s.status === "cancelado" && "line-through")}>{s.concept}</div>
                <div className="text-xs text-(--ink-muted)">
                  {fmtDate(s.due_date)} · {tr("paga {who}", { who: names[s.payer_id] ?? "—" })}
                  {s.status === "cancelado" && s.cancel_reason ? ` · ${s.cancel_reason}` : ""}
                </div>
              </div>
              <span className="tabular-nums">{money(s.amount, s.currency_code)}</span>
              {s.status === "pagado" && s.payment_id ? (
                <Link href={`/erp/accounting/pagos-proveedores/${s.payment_id}`} className="rounded-full focus-visible:ring-2"><ScheduledBadge s={s} today={today} /></Link>
              ) : (
                <ScheduledBadge s={s} today={today} />
              )}
              {s.status === "programado" && (canManage || canPay) && (
                <MoreMenu quiet label={tr("Opciones del pago programado")}>
                  {(close) => (
                    <>
                      {canPay && <MenuItem onClick={() => { close(); window.location.assign(payHref(s)); }}>{tr("Registrar pago")}</MenuItem>}
                      {canManage && <MenuItem onClick={() => { close(); setEditing(s); }}>{tr("Cambiar fecha o monto")}</MenuItem>}
                      {canManage && <MenuItem tone="danger" onClick={() => { close(); setCancelling(s); }}>{tr("Cancelar pago programado")}</MenuItem>}
                    </>
                  )}
                </MoreMenu>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-(--ink-muted)">{open ? tr("Sin pagos programados. Prográmalos con las condiciones del proveedor para que a Cuentas por pagar le llegue cada fecha.") : tr("Sin pagos programados.")}</p>
      )}
      {live.length > 0 && (
        <div className="flex flex-wrap justify-between gap-2 text-xs">
          <span className="text-(--ink-muted)">{doc.total > 0 ? tr("Total {t}", { t: money(doc.total, doc.currency) }) : ""}</span>
          <span>
            {tr("Programado")} <b className="tabular-nums">{pct(t.programmed)}</b> · {tr("Pagado")} <b className="tabular-nums">{pct(t.paid)}</b>
            {doc.total > 0 && t.unscheduled > 0 && <> · {tr("Sin programar")} <b className="tabular-nums text-warning">{money(t.unscheduled, doc.currency)}</b></>}
          </span>
        </div>
      )}
      {cancelled.length > 0 && (
        <button type="button" onClick={() => setShowCancelled((v) => !v)} className="text-xs font-medium text-(--ink-muted) underline underline-offset-4 hover:text-(--ink)">
          {showCancelled ? tr("Ocultar cancelados") : tr("Ver cancelados ({n})", { n: cancelled.length })}
        </button>
      )}
      {canPay && next && (
        <div className="flex justify-end">
          <ButtonLink size="sm" href={payHref(next)}>{tr("Registrar el pago de «{c}»", { c: next.concept })}</ButtonLink>
        </div>
      )}
      {scheduling && <ScheduleDialog doc={doc} programmed={t.programmed} onClose={() => setScheduling(false)} onDone={reload} />}
      {editing && <EditScheduledDialog item={editing} onClose={() => setEditing(null)} onDone={reload} />}
      {cancelling && <CancelScheduledDialog item={cancelling} onClose={() => setCancelling(null)} onDone={reload} />}
    </section>
  );
}
