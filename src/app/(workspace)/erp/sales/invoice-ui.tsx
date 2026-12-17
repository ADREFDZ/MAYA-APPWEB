"use client";

import Link from "next/link";
import { useState } from "react";
import { Alert, Badge, Button, cn, Dialog, Field, FieldError, Input } from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { dateFormat } from "@/lib/i18n/format";
import { DELIVERY_STATUS_LABEL, DELIVERY_STATUS_TONE, type DeliveryStatus } from "./deliveries-shared";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
import { money } from "./shared";
import { invoiceProblems, round2, shortUuid, type Statement, type StatementRow } from "./invoices-shared";

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });

export type DeliveryItem = { id: string; folio: string; status: DeliveryStatus; created_at: string; delivered_on: string | null; authorized_at: string | null; slabs: number };

const dateFmt = dateFormat({ day: "2-digit", month: "short", timeZone: "America/Mexico_City" });

/**
 * «Entregas» del pedido (ADR-095): cada hoja de surtido o remisión con su factura, anticipo aplicado, cobro y saldo
 * antes de cargar, y el botón que toca (registrar factura o cobro). Abajo, lo que aún no está en ninguna entrega.
 */
export function DeliveriesCard({ deliveries, s, cur, canCollect, onNew, onInvoice, onCollect }: {
  deliveries: DeliveryItem[];
  s: Statement | null;
  cur: string;
  canCollect: boolean;
  /** Nueva hoja de surtido; sin ella no se ofrece el botón. */
  onNew?: () => void;
  onInvoice: (row: StatementRow) => void;
  onCollect: (row: StatementRow) => void;
}) {
  const tr = useTr(ERP_SALES);
  const tl = useTrLoose(ERP_LABELS);
  const rowOf = new Map((s?.rows ?? []).map((r) => [r.delivery_id, r]));
  const notInDelivery = s?.not_in_delivery ?? 0;
  return (
    <section className="rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)">
      <header className="flex flex-wrap items-start justify-between gap-3 px-5 pb-2 pt-4">
        <div className="min-w-0">
          <h2 className="text-base font-medium text-(--ink)">{tr("Entregas")}</h2>
          <p className="mt-0.5 text-xs text-(--ink-muted)">{tr("Cada entrega lleva su factura y se cobra antes de cargar.")}</p>
        </div>
        {onNew && (
          <Button size="sm" variant="secondary" onClick={onNew}>
            <Icon name="plus" className="size-4" />
            {tr("Nueva entrega")}
          </Button>
        )}
      </header>
      {deliveries.length === 0 && notInDelivery <= 0.005 ? (
        <p className="px-5 pb-5 pt-1 text-table text-(--ink-muted)">{tr("Aún no hay entregas.")}</p>
      ) : (
        <ul className="divide-y divide-(--border-card) border-t border-(--border-card)">
          {deliveries.map((d) => {
            const r = rowOf.get(d.id);
            const inv = r?.invoice ?? null;
            const state = d.status === "cancelada" ? { tone: "neutral" as const, label: tl(DELIVERY_STATUS_LABEL.cancelada) } : r ? statementState(r, tr) : { tone: DELIVERY_STATUS_TONE[d.status], label: tl(DELIVERY_STATUS_LABEL[d.status]) };
            const facts = [
              d.status === "entregada" && d.delivered_on ? tr("Entregada el {date}", { date: dateFmt.format(new Date(`${d.delivered_on}T12:00:00`)) }) : tr("Creada el {date}", { date: dateFmt.format(new Date(d.created_at)) }),
              r ? money(inv?.total ?? r.total, cur) : null,
              inv ? `${tr("Factura")} ${inv.payment_method} · ${shortUuid(inv.cfdi_uuid)}` : null,
              inv && inv.advance_applied > 0 ? tr("Anticipo aplicado {amount}", { amount: money(inv.advance_applied, cur) }) : null,
              inv && inv.paid > 0 ? tr("Cobrado {amount}", { amount: money(inv.paid, cur) }) : null,
              d.authorized_at ? tr("Salida con saldo autorizada") : null,
            ].filter(Boolean);
            return (
              <li key={d.id} className={cn("flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5", d.status === "cancelada" && "opacity-60")}>
                <div className="min-w-0 flex-1">
                  <p className="text-table text-(--ink)">
                    <Link href={`/erp/sales/remisiones/${d.id}`} className="font-medium hover:underline">
                      {d.status === "entregada" ? tr("Remisión") : tr("Hoja de surtido")} <span className="tabular-nums">{d.folio}</span>
                    </Link>
                    <span className="text-(--ink-muted)"> · {d.slabs === 1 ? tr("1 placa") : tr("{n} placas", { n: d.slabs })}{r?.qty_m2 ? ` · ${Number(r.qty_m2).toLocaleString("es-MX", { maximumFractionDigits: 2 })} m²` : ""}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-(--ink-muted)">{facts.join(" · ")}</p>
                </div>
                {inv && inv.balance > 0.005 && <span className="text-table font-medium tabular-nums text-(--ink)">{tr("Saldo {amount}", { amount: money(inv.balance, cur) })}</span>}
                <Badge tone={state.tone}>{state.label}</Badge>
                {canCollect && r && !inv && r.status === "surtida" && <Button size="sm" variant="secondary" onClick={() => onInvoice(r)}>{tr("Registrar factura")}</Button>}
                {canCollect && inv && inv.balance > 0.005 && <Button size="sm" onClick={() => onCollect(r!)}>{tr("Registrar cobro")}</Button>}
              </li>
            );
          })}
          {notInDelivery > 0.005 && (
            <li className="flex items-center justify-between gap-3 px-5 py-3.5 text-table text-(--ink-muted)">
              <span className="min-w-0">{tr("Por entregar")} <span className="text-xs">· {tr("aún sin hoja de surtido")}</span></span>
              <span className="shrink-0 tabular-nums">{money(notInDelivery, cur)}</span>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}

/** Estado de una entrega en el estado de cuenta (factura, cobro y carga). */
function statementState(r: StatementRow, tr: (k: "Cargada" | "Facturada · falta cobrar" | "Facturada · lista para cargar" | "Surtida · sin factura" | "Salió sin factura" | "Por surtir") => string) {
  const inv = r.invoice;
  if (inv) {
    if (r.status === "entregada") return { tone: "ok" as const, label: tr("Cargada") };
    return inv.balance > 0.005 ? { tone: "warning" as const, label: tr("Facturada · falta cobrar") } : { tone: "ok" as const, label: tr("Facturada · lista para cargar") };
  }
  if (r.status === "surtida") return { tone: "neutral" as const, label: tr("Surtida · sin factura") };
  if (r.status === "entregada") return { tone: "danger" as const, label: tr("Salió sin factura") };
  return { tone: "neutral" as const, label: tr("Por surtir") };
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
        {problems.length > 0 && (v.cfdi_uuid || v.credit_note_uuid) && <FieldError className="mt-0">{problems.map((p) => tr(p as Parameters<typeof tr>[0])).join(" ")}</FieldError>}
        <Alert tone="info">{tr("Al guardar se generan las pólizas de la factura (con costo y cuentas de orden) y de la aplicación del anticipo.")}</Alert>
      </div>
    </Dialog>
  );
}
