"use client";

import Link from "next/link";
import { useState } from "react";
import { Alert, Badge, Button, Dialog, Field, Input, cn } from "@/components/ui";
import { useTr } from "@/lib/i18n/client";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
import { money } from "./shared";
import { invoiceProblems, round2, shortUuid, type Statement, type StatementRow } from "./invoices-shared";

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });

/** Estado de cuenta del pedido por entrega: anticipo cobrado y aplicado, facturas, cobros y saldo antes de cargar. */
export function StatementCard({ s, canCollect, onInvoice, onCollect }: {
  s: Statement;
  canCollect: boolean;
  onInvoice: (row: StatementRow) => void;
  onCollect: (row: StatementRow) => void;
}) {
  const tr = useTr(ERP_SALES);
  const cur = s.currency;
  const invoicedRows = s.rows.filter((r) => r.invoice).length;
  const dueRow = s.rows.find((r) => r.invoice && r.invoice.balance > 0.005 && r.status !== "entregada");
  return (
    <section className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Kpi label={tr("Valor del pedido")} value={money(s.order_total, cur)} />
        <Kpi label={tr("Anticipo cobrado")} value={money(s.collected, cur)} note={tr("{pct}% del pedido", { pct: Math.round(s.pct * 1000) / 10 })} />
        <Kpi label={tr("Facturado")} value={money(s.invoiced, cur)} note={s.rows.length ? tr("{n} de {t} entregas", { n: invoicedRows, t: s.rows.length }) : undefined} />
        <Kpi label={tr("Anticipo por aplicar")} value={money(s.available, cur)} />
        <Kpi label={tr("Por cobrar antes de cargar")} value={money(s.due_before_load, cur)} note={dueRow ? tr("Entrega {folio}", { folio: dueRow.folio }) : undefined} tone={s.due_before_load > 0.005 ? "warning" : undefined} />
      </div>
      <div className="overflow-x-auto rounded-2xl border border-(--border-card)">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3">
          <p className="text-sm font-semibold text-(--ink)">{tr("Entregas y facturas")}</p>
          <p className="text-xs text-(--ink-muted)">{tr("Anticipo aplicado = % cobrado del pedido × valor de la entrega, sin pasar del disponible.")}</p>
        </div>
        <table className="mt-2 w-full min-w-[880px] text-sm">
          <thead className="text-xs text-(--ink-muted)">
            <tr className="border-b border-(--border-card)">
              <th className="px-4 py-2 text-left font-medium">{tr("Remisión")}</th>
              <th className="px-3 py-2 text-left font-medium">{tr("Estado")}</th>
              <th className="px-3 py-2 text-right font-medium">{tr("Valor entrega")}</th>
              <th className="px-3 py-2 text-left font-medium">{tr("Factura")}</th>
              <th className="px-3 py-2 text-right font-medium">{tr("Anticipo aplicado")}</th>
              <th className="px-3 py-2 text-right font-medium">{tr("Cobrado")}</th>
              <th className="px-3 py-2 text-right font-medium">{tr("Saldo")}</th>
              <th className="w-40 px-4 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-(--border-card)">
            {s.rows.map((r) => {
              const inv = r.invoice;
              const state = inv
                ? r.status === "entregada" ? { tone: "ok" as const, label: tr("Cargada") }
                  : inv.balance > 0.005 ? { tone: "warning" as const, label: tr("Facturada · falta cobrar") }
                  : { tone: "ok" as const, label: tr("Facturada · lista para cargar") }
                : r.status === "surtida" ? { tone: "neutral" as const, label: tr("Surtida · sin factura") }
                : r.status === "entregada" ? { tone: "danger" as const, label: tr("Salió sin factura") }
                : { tone: "neutral" as const, label: tr("Por surtir") };
              return (
                <tr key={r.delivery_id}>
                  <td className="px-4 py-2.5">
                    <Link href={`/erp/sales/remisiones/${r.delivery_id}`} className="font-medium text-(--ink) hover:underline"><span className="font-mono">{r.folio}</span></Link>
                    <span className="block text-xs text-(--ink-muted)">{tr("{n} placas", { n: r.slabs })}{r.qty_m2 ? ` · ${Number(r.qty_m2).toLocaleString("es-MX", { maximumFractionDigits: 2 })} m²` : ""}</span>
                  </td>
                  <td className="px-3 py-2.5"><Badge tone={state.tone}>{state.label}</Badge></td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{money(inv?.total ?? r.total, cur)}</td>
                  <td className="px-3 py-2.5">
                    {inv ? (
                      <>
                        <span className="font-mono text-xs text-(--ink)">{inv.payment_method} · {shortUuid(inv.cfdi_uuid)}</span>
                        {inv.credit_note_uuid && <span className="block font-mono text-xs text-(--ink-muted)">{tr("Egreso 07")} · {shortUuid(inv.credit_note_uuid)}</span>}
                      </>
                    ) : <span className="text-(--ink-muted)">—</span>}
                  </td>
                  <td className={cn("px-3 py-2.5 text-right tabular-nums", !inv && "text-(--ink-muted)")}>
                    {inv ? money(inv.advance_applied, cur) : <>{money(r.suggested_advance, cur)} <span className="block text-xs">{tr("sugerido")}</span></>}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{inv ? money(inv.paid, cur) : <span className="text-(--ink-muted)">—</span>}</td>
                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{inv ? money(inv.balance, cur) : <span className="font-normal text-(--ink-muted)">—</span>}</td>
                  <td className="px-4 py-2.5 text-right">
                    {canCollect && !inv && r.status === "surtida" && <Button size="sm" variant="secondary" onClick={() => onInvoice(r)}>{tr("Registrar factura")}</Button>}
                    {canCollect && inv && inv.balance > 0.005 && <Button size="sm" onClick={() => onCollect(r)}>{tr("Registrar cobro")}</Button>}
                  </td>
                </tr>
              );
            })}
            {s.not_in_delivery > 0.005 && (
              <tr className="text-(--ink-muted)">
                <td className="px-4 py-2.5"><span className="font-medium text-(--ink)">{tr("Por entregar")}</span><span className="block text-xs">{tr("aún sin hoja de surtido")}</span></td>
                <td className="px-3 py-2.5">—</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{money(s.not_in_delivery, cur)}</td>
                <td colSpan={5} />
              </tr>
            )}
            {!s.rows.length && s.not_in_delivery <= 0.005 && (
              <tr><td colSpan={8} className="px-4 py-4 text-sm text-(--ink-muted)">{tr("Sin entregas todavía.")}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Kpi({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: "warning" }) {
  return (
    <div className={cn("rounded-2xl border px-4 py-3", tone === "warning" ? "border-warning/50 bg-warning/5" : "border-(--border-card)")}>
      <p className={cn("text-xs", tone === "warning" ? "text-warning" : "text-(--ink-muted)")}>{label}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums text-(--ink)">{value}</p>
      {note && <p className={cn("text-xs", tone === "warning" ? "text-warning" : "text-(--ink-muted)")}>{note}</p>}
    </div>
  );
}

/** Registrar el CFDI de una entrega: el sistema trae importes, anticipo sugerido y método; se capturan los UUID. */
export function InvoiceDialog({ row, cur, available, pending, onClose, onSave }: {
  row: StatementRow;
  cur: string;
  available: number;
  pending: boolean;
  onClose: () => void;
  onSave: (v: Record<string, unknown>) => void;
}) {
  const tr = useTr(ERP_SALES);
  const suggestedPue = round2(row.total - row.suggested_advance) <= 0;
  const [v, setV] = useState({ cfdi_uuid: "", cfdi_date: today(), payment_method: suggestedPue ? "PUE" : "PPD", advance: String(row.suggested_advance), credit_note_uuid: "", exchange_rate: "" });
  const advance = round2(Number(v.advance) || 0);
  const problems = invoiceProblems({ ...v, advance }, row, today());
  const lowered = advance < row.suggested_advance - 0.005;
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Registrar factura de {folio}", { folio: row.folio })}
      description={tr("Se timbra en la plataforma de facturación de hoy; aquí se liga por su UUID.")}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
          <Button disabled={pending || problems.length > 0} onClick={() => onSave({
            cfdi_uuid: v.cfdi_uuid.trim(), cfdi_date: v.cfdi_date, payment_method: v.payment_method, advance_applied: advance,
            credit_note_uuid: advance > 0 ? v.credit_note_uuid.trim() : null, exchange_rate: v.exchange_rate ? Number(v.exchange_rate) : null,
          })}>{pending ? tr("Guardando…") : tr("Registrar factura")}</Button>
        </div>
      }
    >
      <div className="space-y-3">
        <dl className="space-y-1 rounded-xl bg-(--surface-subtle) px-4 py-3 text-sm tabular-nums">
          <div className="flex justify-between"><dt className="text-(--ink-muted)">{tr("Valor de la entrega (sin IVA)")}</dt><dd>{money(row.subtotal, cur)}</dd></div>
          <div className="flex justify-between"><dt className="text-(--ink-muted)">{tr("IVA")}</dt><dd>{money(row.tax_total, cur)}</dd></div>
          <div className="flex justify-between border-t border-(--border-card) pt-1.5 font-semibold"><dt>{tr("Total de la factura")}</dt><dd>{money(row.total, cur)}</dd></div>
        </dl>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tr("UUID de la factura")} htmlFor="inv-uuid"><Input id="inv-uuid" maxLength={36} placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" value={v.cfdi_uuid} onChange={set("cfdi_uuid")} className="font-mono text-xs" /></Field>
          <Field label={tr("Fecha del CFDI")} htmlFor="inv-date"><Input id="inv-date" type="date" max={today()} value={v.cfdi_date} onChange={set("cfdi_date")} /></Field>
        </div>
        <Field label={tr("Método de pago")} htmlFor="inv-ppd" hint={suggestedPue ? tr("Sugerido: PUE, porque el anticipo cubre toda la entrega.") : tr("Sugerido: PPD, porque el saldo de esta entrega no está cobrado.")}>
          <div className="grid grid-cols-2 overflow-hidden rounded-xl border border-(--border-card)" role="group" aria-label={tr("Método de pago")}>
            {(["PPD", "PUE"] as const).map((m) => (
              <button key={m} id={m === "PPD" ? "inv-ppd" : undefined} type="button" aria-pressed={v.payment_method === m} onClick={() => setV((x) => ({ ...x, payment_method: m }))}
                className={cn("px-3 py-2 text-sm transition-colors", v.payment_method === m ? "bg-(--maya-neutral-black) !text-white" : "bg-white text-(--ink) hover:bg-(--surface-subtle)")}>
                {m === "PPD" ? tr("PPD · queda saldo") : tr("PUE · ya está pagada")}
              </button>
            ))}
          </div>
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tr("Anticipo a aplicar")} htmlFor="inv-adv" hint={tr("Sugerido {s} · disponible {a}", { s: money(row.suggested_advance, cur), a: money(available, cur) })}>
            <Input id="inv-adv" type="number" inputMode="decimal" min="0" max={row.suggested_advance} step="0.01" value={v.advance} onChange={set("advance")} onFocus={(e) => e.currentTarget.select()} />
          </Field>
          <Field label={tr("UUID del CFDI de egreso (07)")} htmlFor="inv-cn" hint={tr("Nota de crédito que aplica el anticipo.")}>
            <Input id="inv-cn" maxLength={36} disabled={advance <= 0} placeholder="xxxxxxxx-xxxx-…" value={v.credit_note_uuid} onChange={set("credit_note_uuid")} className="font-mono text-xs" />
          </Field>
        </div>
        {cur !== "MXN" && (
          <Field label={tr("Tipo de cambio de la factura")} htmlFor="inv-xr" hint={tr("Vacío = el FIX del DOF de la fecha del CFDI.")}>
            <Input id="inv-xr" type="number" inputMode="decimal" min="0" step="0.0001" value={v.exchange_rate} onChange={set("exchange_rate")} />
          </Field>
        )}
        {lowered && <Alert tone="warning">{tr("Aplicas menos anticipo del sugerido: el cliente pagará más saldo antes de cargar.")}</Alert>}
        <dl className="space-y-1 rounded-xl bg-(--surface-subtle) px-4 py-3 text-sm tabular-nums">
          <div className="flex justify-between"><dt className="text-(--ink-muted)">{tr("Total de la factura")}</dt><dd>{money(row.total, cur)}</dd></div>
          <div className="flex justify-between"><dt className="text-(--ink-muted)">{tr("Anticipo aplicado")}</dt><dd>−{money(advance, cur)}</dd></div>
          <div className="flex justify-between border-t border-(--border-card) pt-1.5 font-semibold"><dt>{tr("Saldo a cobrar antes de cargar")}</dt><dd>{money(Math.max(round2(row.total - advance), 0), cur)}</dd></div>
        </dl>
        {problems.length > 0 && (v.cfdi_uuid || v.credit_note_uuid) && <p className="text-xs text-danger">{problems.map((p) => tr(p as Parameters<typeof tr>[0])).join(" ")}</p>}
        <p className="rounded-xl bg-info/10 px-3 py-2 text-xs text-info">{tr("Al guardar se generan las pólizas de la factura (con costo y cuentas de orden) y de la aplicación del anticipo.")}</p>
      </div>
    </Dialog>
  );
}
