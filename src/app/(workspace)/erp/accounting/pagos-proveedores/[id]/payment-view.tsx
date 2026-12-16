"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Alert, Badge, Button, Dialog, Field, Input, Textarea, useToast } from "@/components/ui";
import { BackLink } from "@/components/layout/back-link";
import { useRealtime } from "@/lib/realtime";
import { money } from "../../../sales/shared";
import { fmtDate, supplierName, today } from "../../../purchases/shared";
import { applyAdvance, cancelSupplierPayment, loadPayables, unapplyPayment } from "../actions";
import { METHOD_LABEL, appDocHref, appDocLabel, paymentTotals, type OpenDoc, type PaymentApp, type PaymentRow } from "../shared";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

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

  return (
    <div className="space-y-5">
      <BackLink fallback="/erp/accounting/pagos-proveedores" fallbackLabel={tr("Pagos a proveedores")} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-[22rem]">
          <h1 className="text-xl font-semibold tracking-tight text-(--ink) sm:text-2xl">{tr("Pago a proveedor")} <span className="font-mono">{p.folio}</span></h1>
          <p className="mt-1 text-xs text-(--ink-muted)">{tr("Registrado por {name}", { name: name(p.created_by) })}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
          <Badge tone={live ? (unapplied > 0 ? "warning" : "ok") : "danger"}>{live ? (unapplied > 0 ? tr("Con anticipo por aplicar") : tr("Aplicado")) : tr("Cancelado")}</Badge>
          {canManage && live && unapplied > 0 && <Button size="sm" onClick={() => setDialog({ kind: "apply" })}>{tr("Aplicar a factura")}</Button>}
          {canManage && live && <Button size="sm" variant="ghost" disabled={laterApplied} title={laterApplied ? tr("Revierte primero las aplicaciones del anticipo.") : undefined} onClick={() => setDialog({ kind: "cancel" })}>{tr("Cancelar pago")}</Button>}
        </div>
      </div>

      {stale && <Alert tone="info">{tr("Otra persona actualizó este pago; ya ves la versión más reciente.")}</Alert>}
      {!live && <Alert tone="danger">{tr("Cancelado")}{p.cancel_reason ? `: ${p.cancel_reason.trim().replace(/[.;,]?$/, ".")}` : "."} {tr("Sus pólizas se revirtieron.")}</Alert>}

      <section className="grid gap-4 rounded-2xl border border-(--border-card) p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <Info label={tr("Proveedor")} value={supplierName(p.accounts)} />
        <Info label={tr("Fecha del pago")} value={fmtDate(p.paid_on)} />
        <Info label={tr("Cuenta de donde salió")} value={`${p.bank_accounts?.bank_name ?? "—"} · ${p.currency_code}`} />
        <Info label={tr("Método y referencia")} value={`${tl(METHOD_LABEL[p.method])}${p.reference ? ` · ${p.reference}` : ""}`} />
        <Info label={tr("Monto pagado")} value={money(p.amount, p.currency_code) + (p.currency_code !== "MXN" ? `\n${money(Math.round(p.amount * p.exchange_rate * 100) / 100, "MXN")} · TC ${Number(p.exchange_rate).toFixed(4)}` : "")} />
        <Info label={tr("Aplicado a facturas")} value={money(applied, p.currency_code)} />
        <Info label={tr("Anticipo por aplicar")} value={money(unapplied, p.currency_code)} strong={unapplied > 0} />
        <div className="min-w-0">
          <p className="text-[11px] text-(--ink-muted)">{tr("Ligado a")}</p>
          <p className="mt-0.5 font-medium text-(--ink)">
            {p.po_id ? <Link className="hover:underline" href={`/erp/purchases/ordenes/${p.po_id}`}>OC {p.purchase_orders?.folio}</Link> : p.sipl_id ? <Link className="hover:underline" href={`/erp/purchases/sipl/${p.sipl_id}`}>SIPL {p.supplier_invoices?.folio}</Link> : "—"}
          </p>
        </div>
        {p.notes && <div className="sm:col-span-2 lg:col-span-4"><Info label={tr("Notas internas")} value={p.notes} /></div>}
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-(--ink)">{tr("Aplicaciones")}</h2>
        {p.supplier_payment_applications.length ? (
          <div className="overflow-x-auto rounded-2xl border border-(--border-card)">
            <table className="w-full min-w-[640px] text-xs">
              <thead className="bg-(--surface-subtle) text-(--ink-muted)">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">{tr("Factura")}</th>
                  <th className="px-3 py-2 text-left font-medium">{tr("Fecha")}</th>
                  <th className="px-3 py-2 text-left font-medium">{tr("Cómo")}</th>
                  <th className="px-3 py-2 text-right font-medium">{tr("Importe")}</th>
                  <th className="w-24 px-3 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-(--border-card)">
                {p.supplier_payment_applications.slice().sort((a, b) => a.applied_on.localeCompare(b.applied_on)).map((a) => (
                  <tr key={a.id} className={a.status === "revertida" ? "text-(--ink-muted) line-through decoration-(--ink-muted)/40" : ""}>
                    <td className="px-3 py-2"><Link href={appDocHref(a)} className="font-medium hover:underline">{appDocLabel(a)}</Link>{(a.supplier_invoices?.invoice_number || a.vendor_bills?.invoice_number) && <span className="block text-(--ink-muted)">{tr("Factura")} {a.supplier_invoices?.invoice_number ?? a.vendor_bills?.invoice_number}</span>}</td>
                    <td className="whitespace-nowrap px-3 py-2">{fmtDate(a.applied_on)}</td>
                    <td className="px-3 py-2">{a.with_payment ? tr("Al pagar") : tr("Anticipo aplicado")}{a.status === "revertida" && <span className="block no-underline">{tr("Revertida")}{a.revert_reason ? `: ${a.revert_reason}` : ""}</span>}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(a.amount, p.currency_code)}</td>
                    <td className="px-3 py-2 text-right">{canManage && live && a.status === "vigente" && (p.po_id || p.sipl_id) && <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: "unapply", app: a })}>{tr("Revertir")}</Button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-(--ink-muted)">{tr("Aún no se aplica a ninguna factura: todo es anticipo.")}</p>
        )}
      </section>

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

function Info({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] text-(--ink-muted)">{label}</p>
      <p className={`mt-0.5 whitespace-pre-line font-medium ${strong ? "text-warning" : "text-(--ink)"}`}>{value}</p>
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
