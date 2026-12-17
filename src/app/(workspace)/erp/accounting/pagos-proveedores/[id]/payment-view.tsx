"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Alert, Badge, Button, cn, Dialog, DocColumn, DocColumns, DocField, DocSub, Field, Input, MenuItem, MoreMenu, Notice, NoticeStack, PageHeader, Textarea, Totals, useToast } from "@/components/ui";
import { useRealtime } from "@/lib/realtime";
import { money } from "../../../sales/shared";
import { fmtDate, supplierName, today } from "../../../purchases/shared";
import { applyAdvance, cancelSupplierPayment, loadPayables, unapplyPayment } from "../actions";
import { METHOD_LABEL, appDocHref, appDocLabel, paymentTotals, type OpenDoc, type PaymentApp, type PaymentRow } from "../shared";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

/** Tarjeta del documento (mismo molde que el pedido). */
const CARD = "min-w-0 rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)";

/** Pago a proveedor: datos, a qué facturas se aplicó, el anticipo por aplicar y sus acciones. */
export function PaymentView({ payment: p, canManage, people, userId }: { payment: PaymentRow; canManage: boolean; people: Record<string, string>; userId: string }) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_PURCHASES);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [dialog, setDialog] = useState<{ kind: "apply" } | { kind: "cancel" } | { kind: "unapply"; app: PaymentApp } | null>(null);
  const [stale, setStale] = useState(false);
  const own = useRef(0);
  const { applied, unapplied } = paymentTotals(p);
  const live = p.status === "registrado";
  const laterApplied = p.supplier_payment_applications.some((a) => a.status === "vigente" && !a.with_payment);
  const name = (id: string | null) => (!id ? "—" : id === userId ? tr("tú") : (people[id] ?? "—"));

  useRealtime<Record<string, unknown>>(
    ["erp:purchasing:all"],
    ({ table, record }) => {
      if (table !== "supplier_payments" && table !== "supplier_payment_applications") return;
      if (table === "supplier_payments" && record?.id !== p.id) return;
      if (Date.now() - own.current > 4000) setStale(true);
      router.refresh();
    },
    { onResync: () => router.refresh() },
  );
  useEffect(() => { if (stale) { const t = setTimeout(() => setStale(false), 6000); return () => clearTimeout(t); } }, [stale]);

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, okMsg: string) =>
    start(async () => {
      own.current = Date.now();
      const r = await fn();
      if (!r.ok) return void toast.error(r.error ?? tr("No se pudo."));
      toast.ok(okMsg);
      setDialog(null);
      router.refresh();
    });

  const pct = p.amount > 0 ? (applied / Number(p.amount)) * 100 : 0;
  const linked = p.po_id
    ? <Link className="font-medium text-(--ink) underline decoration-(--border-card) underline-offset-4 hover:decoration-(--ink)" href={`/erp/purchases/ordenes/${p.po_id}`}>{tr("OC {folio}", { folio: p.purchase_orders?.folio ?? "" })}</Link>
    : p.sipl_id
      ? <Link className="font-medium text-(--ink) underline decoration-(--border-card) underline-offset-4 hover:decoration-(--ink)" href={`/erp/purchases/sipl/${p.sipl_id}`}>{tr("SIPL {folio}", { folio: p.supplier_invoices?.folio ?? "" })}</Link>
      : null;
  const apps = p.supplier_payment_applications.slice().sort((a, b) => a.applied_on.localeCompare(b.applied_on));

  return (
    <div className="space-y-5">
      <PageHeader
        back={{ href: "/erp/accounting/pagos-proveedores", label: tr("Pagos a proveedores") }}
        title={<>{tr("Pago a proveedor")} <span className="tabular-nums">{p.folio}</span></>}
        status={<Badge tone={live ? (unapplied > 0 ? "warning" : "ok") : "danger"}>{live ? (unapplied > 0 ? tr("Con anticipo por aplicar") : tr("Aplicado")) : tr("Cancelado")}</Badge>}
        lead={<>{supplierName(p.accounts)} · {fmtDate(p.paid_on)}{linked && <> · {linked}</>}</>}
        actions={
          <>
            {canManage && live && (
              <MoreMenu label={tr("Más acciones del pago")}>
                {() => (
                  <MenuItem tone="danger" disabled={laterApplied} hint={laterApplied ? tr("Revierte antes") : undefined} onClick={() => setDialog({ kind: "cancel" })}>{tr("Cancelar pago")}</MenuItem>
                )}
              </MoreMenu>
            )}
            {canManage && live && unapplied > 0 && (
              <div className="max-sm:order-first max-sm:w-full max-sm:[&>*]:w-full">
                <Button onClick={() => setDialog({ kind: "apply" })}>{tr("Aplicar a factura")}</Button>
              </div>
            )}
          </>
        }
      />

      <NoticeStack max={1}>
        {!live && (
          <Notice tone="danger" title={tr("Pago cancelado")}>
            {p.cancel_reason ? `${p.cancel_reason.trim().replace(/[.;,]?$/, ".")} ` : ""}{tr("Sus pólizas se revirtieron.")}
          </Notice>
        )}
        {live && laterApplied && canManage && (
          <Notice tone="info" title={tr("Para cancelar el pago")}>{tr("Revierte primero las aplicaciones del anticipo.")}</Notice>
        )}
        {stale && (
          <Notice tone="info" title={tr("Otra persona actualizó este pago")} onDismiss={() => setStale(false)}>
            {tr("Ya ves la versión más reciente.")}
          </Notice>
        )}
      </NoticeStack>

      <DocColumns>
        <DocColumn>
          <section className={cn(CARD, "max-lg:order-1")}>
            <h2 className="px-5 pb-1 pt-4 text-base font-medium text-(--ink)">{tr("Datos del pago")}</h2>
            <dl className="grid gap-x-8 gap-y-5 px-5 pb-5 pt-3 sm:grid-cols-2">
              <DocField label={tr("Proveedor")}>
                {supplierName(p.accounts)}
                <DocSub>{linked ? <>{tr("Ligado a")} {linked}</> : null}</DocSub>
              </DocField>
              <DocField label={tr("Salió de")}>
                {p.bank_accounts?.bank_name ?? "—"}
                <DocSub>{[fmtDate(p.paid_on), `${tl(METHOD_LABEL[p.method])}${p.reference ? ` · ${p.reference}` : ""}`].join(" · ")}</DocSub>
                <DocSub>{tr("Registró {name}", { name: name(p.created_by) })}</DocSub>
              </DocField>
              {p.notes && (
                <DocField label={tr("Notas internas")} className="sm:col-span-2">
                  <span className="whitespace-pre-line text-table font-normal">{p.notes}</span>
                </DocField>
              )}
            </dl>
          </section>

          <section className={cn(CARD, "max-lg:order-3")}>
            <header className="px-5 pb-2 pt-4">
              <h2 className="text-base font-medium text-(--ink)">{tr("Aplicaciones")}</h2>
              <p className="mt-0.5 text-xs text-(--ink-muted)">{tr("A qué facturas del proveedor se aplicó este pago.")}</p>
            </header>
            {apps.length ? (
              <ul className="divide-y divide-(--border-card) border-t border-(--border-card)">
                {apps.map((a) => {
                  const reverted = a.status === "revertida";
                  const num = a.supplier_invoices?.invoice_number ?? a.vendor_bills?.invoice_number;
                  return (
                    <li key={a.id} className={cn("flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5", reverted && "opacity-60")}>
                      <div className="min-w-0 flex-1">
                        <Link href={appDocHref(a)} className={cn("text-table font-medium text-(--ink) hover:underline", reverted && "line-through")}>{appDocLabel(a)}</Link>
                        <p className="mt-0.5 text-xs text-(--ink-muted)">
                          {[num ? tr("Factura {n}", { n: num }) : null, fmtDate(a.applied_on), a.with_payment ? tr("Al pagar") : tr("Anticipo aplicado"), reverted ? `${tr("Revertida")}${a.revert_reason ? `: ${a.revert_reason}` : ""}` : null].filter(Boolean).join(" · ")}
                        </p>
                      </div>
                      <span className={cn("text-table font-medium tabular-nums text-(--ink)", reverted && "line-through")}>{money(a.amount, p.currency_code)}</span>
                      {canManage && live && !reverted && (p.po_id || p.sipl_id) && <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: "unapply", app: a })}>{tr("Revertir")}</Button>}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="px-5 pb-5 pt-1 text-table text-(--ink-muted)">{tr("Aún no se aplica a ninguna factura: todo es anticipo.")}</p>
            )}
          </section>
        </DocColumn>

        <DocColumn>
          <aside className={cn(CARD, "p-5 max-lg:order-2")}>
            <h2 className="mb-4 text-base font-medium text-(--ink)">{tr("Resumen")}</h2>
            <Totals
              rows={[
                { key: "amt", label: `${tr("Monto pagado")} ${p.currency_code}`, value: money(p.amount, p.currency_code), kind: "total" },
                ...(p.currency_code !== "MXN" ? [{ key: "mxn", label: tr("En pesos (TC {rate})", { rate: Number(p.exchange_rate).toFixed(4) }), value: money(Math.round(p.amount * p.exchange_rate * 100) / 100, "MXN"), kind: "muted" as const }] : []),
                { key: "app", label: tr("Aplicado a facturas"), value: money(applied, p.currency_code), kind: "ok" },
                { key: "un", label: tr("Anticipo por aplicar"), value: money(unapplied, p.currency_code) },
              ]}
              meter={live ? { pct, label: tr("Aplicado"), tone: unapplied > 0.004 ? "ink" : "ok", hint: unapplied > 0.004 ? tr("Se aplica cuando llega la factura del proveedor.") : tr("Todo aplicado.") } : undefined}
            />
          </aside>
        </DocColumn>
      </DocColumns>

      {dialog?.kind === "apply" && <ApplyDialog payment={p} unapplied={unapplied} pending={pending} onClose={() => setDialog(null)} onSave={(d, amt, on) => run(() => applyAdvance(p.id, d.doc_type, d.id, amt, on), tr("Anticipo aplicado"))} />}
      {dialog?.kind === "cancel" && (
        <Reason title={tr("Cancelar pago {folio}", { folio: p.folio })} description={tr("Para pagos capturados por error. Sus pólizas se revierten y las facturas vuelven a quedar con saldo.")} confirm={tr("Cancelar pago")} pending={pending} onClose={() => setDialog(null)} onSave={(t) => run(() => cancelSupplierPayment(p.id, t), tr("Pago cancelado"))} />
      )}
      {dialog?.kind === "unapply" && (
        <Reason title={tr("Revertir aplicación a {doc}", { doc: appDocLabel(dialog.app) })} description={tr("El importe vuelve a quedar como anticipo por aplicar y su póliza se revierte.")} confirm={tr("Revertir")} pending={pending} onClose={() => setDialog(null)} onSave={(t) => run(() => unapplyPayment(dialog.app.id, t), tr("Aplicación revertida"))} />
      )}
    </div>
  );
}

/** Elige la factura (misma moneda y proveedor) y cuánto del anticipo se le aplica. */
export function ApplyDialog({ payment, unapplied, pending, onClose, onSave, onlyDoc }: {
  payment: Pick<PaymentRow, "supplier_id" | "currency_code" | "folio">; unapplied: number; pending: boolean; onClose: () => void;
  onSave: (d: OpenDoc, amount: number, on: string) => void; onlyDoc?: { doc_type: "sipl" | "gasto"; id: string };
}) {
  const tr = useTr(ERP_PURCHASES);
  const [docs, setDocs] = useState<OpenDoc[] | null>(null);
  const [sel, setSel] = useState<string>("");
  const [amount, setAmount] = useState("");
  const [on, setOn] = useState(today());
  useEffect(() => {
    loadPayables(payment.supplier_id, payment.currency_code).then((r) => {
      const list = r.ok ? r.data!.docs.filter((d) => !d.held && (!onlyDoc || (d.doc_type === onlyDoc.doc_type && d.id === onlyDoc.id))) : [];
      setDocs(list);
      if (list[0]) { setSel(`${list[0].doc_type}:${list[0].id}`); setAmount(String(Math.min(unapplied, list[0].balance))); }
    });
  }, [payment.supplier_id, payment.currency_code, unapplied, onlyDoc]);
  const doc = docs?.find((d) => `${d.doc_type}:${d.id}` === sel) ?? null;
  const amt = Number(amount);
  const ok = !!doc && amt > 0 && amt <= unapplied + 0.004 && amt <= doc.balance + 0.004;
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Aplicar anticipo {folio}", { folio: payment.folio })}
      description={tr("Por aplicar: {amount}. La póliza usa el tipo de cambio del anticipo; la diferencia cambiaria la calcula el sistema.", { amount: money(unapplied, payment.currency_code) })}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
          <Button disabled={pending || !ok} onClick={() => doc && onSave(doc, amt, on)}>{tr("Aplicar")}</Button>
        </div>
      }
    >
      {docs === null ? (
        <p className="text-sm text-(--ink-muted)">{tr("Cargando facturas…")}</p>
      ) : !docs.length ? (
        <Alert tone="info">{tr("El proveedor no tiene facturas abiertas en {cur}. Cuando llegue la SIPL o la factura de gasto, aplica el anticipo desde aquí o desde la factura.", { cur: payment.currency_code })}</Alert>
      ) : (
        <div className="space-y-3">
          <div className="space-y-1.5">
            {docs.map((d) => {
              const k = `${d.doc_type}:${d.id}`;
              return (
                <label key={k} className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-3 py-2 text-sm ${sel === k ? "border-(--maya-neutral-black)" : "border-(--border-card)"}`}>
                  <span className="flex items-center gap-2">
                    <input type="radio" name="doc" className="accent-(--maya-neutral-black)" checked={sel === k} onChange={() => { setSel(k); setAmount(String(Math.min(unapplied, d.balance))); }} />
                    <span><span className="font-medium">{d.folio}</span>{d.number && <span className="block text-xs text-(--ink-muted)">{tr("Factura")} {d.number}</span>}</span>
                  </span>
                  <span className="text-right text-xs tabular-nums text-(--ink-muted)">{tr("Saldo")}<span className="block text-sm font-medium text-(--ink)">{money(d.balance, d.currency)}</span></span>
                </label>
              );
            })}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={tr("Importe a aplicar")} htmlFor="ap-amt"><Input id="ap-amt" inputMode="decimal" className="text-right" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
            <Field label={tr("Fecha")} htmlFor="ap-date"><Input id="ap-date" type="date" max={today()} value={on} onChange={(e) => setOn(e.target.value)} /></Field>
          </div>
        </div>
      )}
    </Dialog>
  );
}

function Reason({ title, description, confirm, pending, onClose, onSave }: { title: string; description: string; confirm: string; pending: boolean; onClose: () => void; onSave: (t: string) => void }) {
  const tr = useTr(ERP_PURCHASES);
  const [t, setT] = useState("");
  return (
    <Dialog open onClose={onClose} title={title} description={description}
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button><Button variant="danger" disabled={pending || !t.trim()} onClick={() => onSave(t)}>{confirm}</Button></div>}>
      <Field label={tr("Motivo")} htmlFor="pr-why"><Textarea id="pr-why" rows={3} maxLength={500} value={t} onChange={(e) => setT(e.target.value)} /></Field>
    </Dialog>
  );
}
