"use client";

import { useEffect, useState, useTransition } from "react";
import { Button, Dialog, Field, Input, Notice, Select, Textarea, cn, useToast } from "@/components/ui";
import { useTr } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import { proposeSchedule, type ProposalRow, type ScheduledPayment } from "@/lib/erp/scheduled-payments";
import { money } from "../sales/shared";
import { today } from "./shared";
import { cancelScheduledPayment, createScheduledPayments, listPayers, updateScheduledPayment } from "../accounting/pagos-programados/actions";

/** Piezas reutilizables de «Pagos programados» (ADR-120): programar, cambiar y cancelar. */

export type Payer = { id: string; name: string };
const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: string) => (Number.isFinite(Number(v)) ? Number(v) : 0);

let payersCache: Promise<Payer[]> | null = null;
/** Quién puede pagar (una sola consulta por pestaña). */
export function usePayers(): Payer[] {
  const [list, setList] = useState<Payer[]>([]);
  useEffect(() => {
    let alive = true;
    (payersCache ??= listPayers().catch(() => [])).then((x) => alive && setList(x));
    return () => {
      alive = false;
    };
  }, []);
  return list;
}

export type ScheduleDoc = {
  type: "oc" | "sipl";
  id: string;
  label: string;
  currency: string;
  total: number;
  terms: string | null;
  supplierTerms: { name: string; advance_pct: number | null; days: number | null } | null;
  eta: string | null;
};

/** «Programar pagos»: propuesta con las condiciones del proveedor, editable renglón por renglón. */
export function ScheduleDialog({ doc, programmed, onClose, onDone }: { doc: ScheduleDoc; programmed: number; onClose: () => void; onDone: () => void }) {
  const tr = useTr(ERP_PURCHASES);
  const toast = useToast();
  const payers = usePayers();
  const [pending, start] = useTransition();
  const [rows, setRows] = useState<ProposalRow[] | null>(null);
  useEffect(() => {
    if (rows || !payers.length) return;
    setRows(proposeSchedule({
      total: doc.total, programmed, advancePct: doc.supplierTerms?.advance_pct ?? null, days: doc.supplierTerms?.days ?? null,
      today: today(), eta: doc.eta, payer: payers[0].id,
    }));
  }, [payers, rows, doc, programmed]);

  // Dividir en anticipo y saldo con el % que acordó el proveedor (se escribe; no se lee del texto de condiciones).
  const [split, setSplit] = useState("");
  const applySplit = () => {
    const pct = num(split);
    if (pct <= 0 || pct >= 100 || !payers.length) return;
    const payer = rows?.[0]?.payer_id || payers[0].id;
    setRows(proposeSchedule({ total: doc.total, programmed: 0, advancePct: pct, days: null, today: today(), eta: doc.eta, payer }));
  };
  const set = (i: number, patch: Partial<ProposalRow>) => setRows((rs) => rs!.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  // El % y el monto se acompañan: al cambiar uno se recalcula el otro sobre el total del documento.
  const setPct = (i: number, v: string) => set(i, { pct: v, amount: doc.total > 0 && num(v) > 0 ? r2((doc.total * num(v)) / 100).toFixed(2) : rows![i].amount });
  const setAmount = (i: number, v: string) => set(i, { amount: v, pct: doc.total > 0 && num(v) > 0 ? String(r2((num(v) / doc.total) * 100)) : "" });
  const sum = r2((rows ?? []).reduce((s, r) => s + num(r.amount), 0));
  const over = doc.total > 0 && programmed + sum > doc.total + 0.004;
  const valid = !!rows?.length && rows.every((r) => r.concept.trim() && num(r.amount) > 0 && r.due_date && r.payer_id);

  const save = () =>
    start(async () => {
      const r = await createScheduledPayments({
        doc_type: doc.type, doc_id: doc.id,
        items: rows!.map((x) => ({ concept: x.concept, amount: num(x.amount), pct: x.pct, due_date: x.due_date, payer_id: x.payer_id })),
      });
      if (!r.ok) return void toast.error(r.error);
      toast.ok(r.data!.n === 1 ? tr("Pago programado") : tr("{n} pagos programados", { n: r.data!.n }));
      onDone();
      onClose();
    });

  const n = rows?.length ?? 0;
  return (
    <Dialog
      open
      onClose={onClose}
      size="xl"
      dismissible={false}
      title={tr("Programar pagos · {doc}", { doc: doc.label })}
      description={[doc.total > 0 ? tr("Total {t}", { t: money(doc.total, doc.currency) }) : null, doc.terms ? tr("Condiciones: «{c}»", { c: doc.terms }) : null].filter(Boolean).join(" · ")}
      footer={
        <div className="flex items-center justify-between gap-3">
          <span className={cn("text-sm", over && "text-danger")}>
            {doc.total > 0
              ? tr("Suma {pct}% · {m}", { pct: r2(((programmed + sum) / doc.total) * 100), m: money(programmed + sum, doc.currency) })
              : tr("Suma {m}", { m: money(sum, doc.currency) })}
          </span>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
            <Button disabled={pending || !valid} onClick={save}>{n === 1 ? tr("Programar el pago") : tr("Programar {n} pagos", { n })}</Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <Notice tone="info" title={doc.supplierTerms?.advance_pct ? tr("Propuesta con el anticipo del proveedor ({p}%)", { p: Number(doc.supplierTerms.advance_pct) }) : doc.supplierTerms ? tr("Propuesta con las condiciones del proveedor: {t}", { t: doc.supplierTerms.name }) : tr("Propuesta editable")}>
          {tr("Ajusta conceptos, fechas y quién paga. Nada se paga solo: queda en la agenda y le llega como pendiente a quien paga.")}
        </Notice>
        {programmed > 0 && <p className="text-xs text-(--ink-muted)">{tr("Ya hay {m} programados o pagados; la propuesta es lo que falta.", { m: money(programmed, doc.currency) })}</p>}
        {!payers.length ? (
          <p className="text-sm text-(--ink-muted)">{tr("Cargando…")}</p>
        ) : (
          <div className="space-y-2">
            <div className="hidden grid-cols-[minmax(0,1.6fr)_72px_minmax(0,1.1fr)_150px_minmax(0,1.2fr)_32px] gap-2 text-xs text-(--ink-muted) md:grid">
              <span>{tr("Concepto")}</span><span>%</span><span>{tr("Monto ({cur})", { cur: doc.currency })}</span><span>{tr("Fecha")}</span><span>{tr("Quién paga")}</span><span />
            </div>
            {rows?.map((r, i) => (
              <div key={i} className="grid grid-cols-2 gap-2 md:grid-cols-[minmax(0,1.6fr)_72px_minmax(0,1.1fr)_150px_minmax(0,1.2fr)_32px]">
                <Input aria-label={tr("Concepto")} maxLength={120} className="col-span-2 md:col-span-1" value={r.concept} onChange={(e) => set(i, { concept: e.target.value })} />
                <Input aria-label="%" inputMode="decimal" className="text-right" value={r.pct} disabled={doc.total <= 0} onChange={(e) => setPct(i, e.target.value)} />
                <Input aria-label={tr("Monto")} inputMode="decimal" className="text-right" value={r.amount} onChange={(e) => setAmount(i, e.target.value)} />
                <Input aria-label={tr("Fecha")} type="date" value={r.due_date} onChange={(e) => set(i, { due_date: e.target.value })} />
                <Select aria-label={tr("Quién paga")} value={r.payer_id} onChange={(e) => set(i, { payer_id: e.target.value })}>
                  {payers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </Select>
                <button type="button" aria-label={tr("Quitar este pago")} disabled={n === 1} onClick={() => setRows((rs) => rs!.filter((_, j) => j !== i))}
                  className="flex size-8 items-center justify-center self-center rounded-full text-(--ink-muted) hover:bg-(--surface-subtle) hover:text-(--ink) disabled:opacity-30">✕</button>
              </div>
            ))}
            <button type="button" disabled={n >= 12} onClick={() => setRows((rs) => [...rs!, { concept: "", pct: "", amount: "", due_date: today(), payer_id: payers[0].id }])}
              className="text-sm font-medium text-(--ink) underline underline-offset-4 disabled:opacity-40">
              {tr("+ Otro pago")}
            </button>
            {doc.total > 0 && programmed <= 0 && (
              <div className="flex flex-wrap items-center gap-2 border-t border-(--border-card) pt-3 text-sm">
                <span className="text-(--ink-muted)">{tr("Dividir en anticipo y saldo:")}</span>
                <Input aria-label={tr("Anticipo (%)")} inputMode="decimal" className="w-20 text-right" placeholder="30" value={split}
                  onChange={(e) => setSplit(e.target.value)} onKeyDown={(e) => e.key === "Enter" && applySplit()} />
                <span className="text-(--ink-muted)">%</span>
                <Button size="sm" variant="secondary" disabled={!(num(split) > 0 && num(split) < 100)} onClick={applySplit}>{tr("Dividir")}</Button>
              </div>
            )}
            {over && <p className="text-xs text-danger">{tr("Lo programado pasa del total del documento. Revisa los montos.")}</p>}
          </div>
        )}
      </div>
    </Dialog>
  );
}

/** Cambiar fecha (posponer), monto, concepto o quién paga. */
export function EditScheduledDialog({ item, onClose, onDone }: { item: ScheduledPayment; onClose: () => void; onDone: () => void }) {
  const tr = useTr(ERP_PURCHASES);
  const toast = useToast();
  const payers = usePayers();
  const [pending, start] = useTransition();
  const [v, setV] = useState({ concept: item.concept, amount: String(Number(item.amount).toFixed(2)), due_date: item.due_date, payer_id: item.payer_id });
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Cambiar pago programado")}
      description={item.concept}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
          <Button
            disabled={pending || !v.concept.trim() || num(v.amount) <= 0 || !v.due_date}
            onClick={() =>
              start(async () => {
                const r = await updateScheduledPayment(item.id, { ...v, amount: num(v.amount) });
                if (!r.ok) return void toast.error(r.error);
                toast.ok(tr("Pago programado actualizado"));
                onDone();
                onClose();
              })
            }
          >
            {tr("Guardar")}
          </Button>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tr("Concepto")} htmlFor="sp-concept" className="sm:col-span-2"><Input id="sp-concept" maxLength={120} value={v.concept} onChange={(e) => setV({ ...v, concept: e.target.value })} /></Field>
        <Field label={tr("Monto ({cur})", { cur: item.currency_code })} htmlFor="sp-amount"><Input id="sp-amount" inputMode="decimal" className="text-right" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} /></Field>
        <Field label={tr("Fecha")} htmlFor="sp-date"><Input id="sp-date" type="date" value={v.due_date} onChange={(e) => setV({ ...v, due_date: e.target.value })} /></Field>
        <Field label={tr("Quién paga")} htmlFor="sp-payer" className="sm:col-span-2">
          <Select id="sp-payer" value={v.payer_id} onChange={(e) => setV({ ...v, payer_id: e.target.value })}>
            {(payers.some((p) => p.id === v.payer_id) ? payers : [{ id: v.payer_id, name: "—" }, ...payers]).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </Field>
      </div>
    </Dialog>
  );
}

/** Cancelar con motivo (queda en la historia; su pendiente se cancela). */
export function CancelScheduledDialog({ item, onClose, onDone }: { item: ScheduledPayment; onClose: () => void; onDone: () => void }) {
  const tr = useTr(ERP_PURCHASES);
  const toast = useToast();
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();
  return (
    <Dialog
      open
      onClose={onClose}
      size="sm"
      title={tr("Cancelar pago programado")}
      description={`${item.concept} · ${money(item.amount, item.currency_code)}`}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
          <Button
            variant="danger"
            disabled={pending || !reason.trim()}
            onClick={() =>
              start(async () => {
                const r = await cancelScheduledPayment(item.id, reason);
                if (!r.ok) return void toast.error(r.error);
                toast.ok(tr("Pago programado cancelado"));
                onDone();
                onClose();
              })
            }
          >
            {tr("Cancelar pago programado")}
          </Button>
        </div>
      }
    >
      <Field label={tr("Motivo")} htmlFor="sp-reason"><Textarea id="sp-reason" rows={2} maxLength={500} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    </Dialog>
  );
}

/** Enlace para registrar el pago desde un pago programado. */
export const payHref = (s: Pick<ScheduledPayment, "id" | "supplier_id" | "po_id" | "sipl_id">) =>
  `/erp/accounting/pagos-proveedores/nuevo?proveedor=${s.supplier_id}${s.po_id ? `&oc=${s.po_id}` : ""}${s.sipl_id ? `&sipl=${s.sipl_id}` : ""}&programado=${s.id}`;
