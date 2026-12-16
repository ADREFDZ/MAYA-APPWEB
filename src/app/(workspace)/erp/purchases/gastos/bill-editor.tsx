"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Alert, Badge, Button, Card, Checkbox, Combobox, Dialog, Field, Input, Select, Textarea, useToast } from "@/components/ui";
import { BackLink } from "@/components/layout/back-link";
import { money } from "../../sales/shared";
import { cancelBill, saveBill } from "../actions";
import { ALLOCATION_LABEL, fmtDate, today, type BillLine, type BillRow } from "../shared";
import type { BillEditorData } from "./editor-data";
import { useTr } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

type LineForm = { expense_type_code: string; account_name: string; service: string; description: string; qty: string; unit_code: string; unit_price: string; taxable: boolean };
const emptyLine = (): LineForm => ({ expense_type_code: "", account_name: "", service: "", description: "", qty: "1", unit_code: "", unit_price: "", taxable: true });
const n = (v: string) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/**
 * Factura de gasto como «New Bill» de SPS: proveedor, ubicación, factura, fechas, condiciones, impuesto,
 * retener pago, tipo de cambio y renglones (cuenta, servicio, descripción, cantidad, unidad, precio, IVA).
 * Ligada a una SIPL: «Esta factura se aplica al costo aterrizado de la SIPL #».
 */
export function BillEditor({ bill, lines, data, canManage, presetSipl, people }: {
  bill: BillRow | null; lines: BillLine[]; data: BillEditorData; canManage: boolean; presetSipl: string | null; people: Record<string, string>;
}) {
  const tr = useTr(ERP_PURCHASES);
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const readOnly = !canManage || bill?.status === "cancelada";
  const [f, setF] = useState(() => ({
    bill_kind: bill?.bill_kind ?? "flete",
    vendor_id: bill?.vendor_id ?? null as string | null,
    warehouse_id: bill?.warehouse_id ?? data.warehouses[0]?.id ?? "",
    invoice_number: bill?.invoice_number ?? "",
    invoice_date: bill?.invoice_date ?? today(),
    due_date: bill?.due_date ?? "",
    payment_terms_code: bill?.payment_terms_code ?? "",
    tax_code: bill?.tax_code ?? (data.taxes.find((t) => t.code === "IVA16")?.code ?? ""),
    currency_code: bill?.currency_code ?? "MXN",
    exchange_rate: bill ? String(bill.exchange_rate) : "",
    sipl_id: bill?.sipl_id ?? presetSipl ?? null as string | null,
    alloc_by_tariff: bill ? String(bill.alloc_by_tariff) : "0",
    hold_payment: bill?.hold_payment ?? false,
    hold_reason: bill?.hold_reason ?? "",
    printed_notes: bill?.printed_notes ?? "",
    internal_notes: bill?.internal_notes ?? "",
  }));
  const [rows, setRows] = useState<LineForm[]>(() =>
    lines.length
      ? lines.map((l) => ({ expense_type_code: l.expense_type_code ?? "", account_name: l.account_name ?? "", service: l.service ?? "", description: l.description ?? "", qty: String(l.qty), unit_code: l.unit_code ?? "", unit_price: String(l.unit_price), taxable: l.taxable }))
      : [emptyLine(), emptyLine(), emptyLine()],
  );
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  // «Vence» se calcula con la fecha de la factura y los días de las condiciones, mientras nadie lo cambie a mano.
  const [dueAuto, setDueAuto] = useState(() => !bill?.due_date);
  const dueFor = (date: string, terms: string) => {
    const days = data.terms.find((t) => t.code === terms)?.days;
    if (!date || days == null) return "";
    const d = new Date(`${date}T12:00:00`);
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
  };
  const setDated = (k: "invoice_date" | "payment_terms_code", v: string) =>
    setF((x) => {
      const next = { ...x, [k]: v };
      return dueAuto ? { ...next, due_date: dueFor(next.invoice_date, next.payment_terms_code) || x.due_date } : next;
    });
  const setRow = (i: number, patch: Partial<LineForm>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const taxRate = data.taxes.find((t) => t.code === f.tax_code)?.rate ?? 0;
  const used = rows.filter((r) => r.description.trim() || r.service.trim() || n(r.unit_price) !== 0);
  const totals = useMemo(() => {
    const sub = used.reduce((t, r) => t + Math.round(n(r.qty) * n(r.unit_price) * 100) / 100, 0);
    const taxable = used.filter((r) => r.taxable).reduce((t, r) => t + Math.round(n(r.qty) * n(r.unit_price) * 100) / 100, 0);
    const tax = Math.round(taxable * taxRate * 100) / 100;
    return { sub, tax, total: sub + tax };
  }, [used, taxRate]);
  const rate = f.currency_code === "MXN" ? 1 : n(f.exchange_rate);
  // Tipos de gasto: lo que va al costo por m², por valor (arancel) y lo que se acredita (IVA de importación).
  const typeOf = (code: string) => data.expenseTypes.find((t) => t.code === code) ?? null;
  const typed = used.some((r) => r.expense_type_code);
  const split = useMemo(() => {
    const amt = (r: LineForm) => Math.round(n(r.qty) * n(r.unit_price) * 100) / 100;
    let m2 = 0, value = 0, nonCost = 0, untyped = 0;
    for (const r of used) {
      const t = typeOf(r.expense_type_code);
      if (!t) untyped += amt(r);
      else if (!t.at_cost) nonCost += amt(r);
      else if (t.allocation === "valor") value += amt(r);
      else m2 += amt(r);
    }
    return { m2, value, nonCost, untyped };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [used, data.expenseTypes]);
  const vendorOpts = data.suppliers.map((s) => ({ value: s.id, label: s.name + (s.kind === "servicios" ? "" : " (inventario)") }));
  const siplLabel = data.sipls.find((s) => s.id === f.sipl_id)?.label;

  const submit = () =>
    start(async () => {
      const r = await saveBill(bill?.id ?? null, {
        ...f,
        exchange_rate: f.currency_code === "MXN" ? 1 : f.exchange_rate,
        alloc_by_tariff: f.sipl_id ? (typed ? Math.round(split.value * rate * 100) / 100 : f.alloc_by_tariff || 0) : 0,
        lines: used.map((x) => ({ ...x, unit_code: x.unit_code || null, expense_type_code: x.expense_type_code || null, taxable: typeOf(x.expense_type_code)?.at_cost === false ? false : x.taxable })),
      });
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.ok(f.sipl_id ? tr("Factura guardada: el costo aterrizado de la SIPL se recalculó") : tr("Factura guardada"));
      if (!bill) router.push(`/erp/purchases/gastos/${r.data!.id}`);
      else router.refresh();
    });
  const doCancel = () =>
    start(async () => {
      const r = await cancelBill(bill!.id, reason);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      setCancelling(false);
      toast.ok(tr("Factura cancelada"));
      router.refresh();
    });

  return (
    <div className="space-y-5">
      <BackLink fallback="/erp/purchases/gastos" fallbackLabel="Facturas de fletes" />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-(--ink) sm:text-2xl">
            {bill ? <>Factura {bill.invoice_number || tr("sin número")} <span className="text-base font-normal text-(--ink-muted)">· Transacción {bill.folio}</span></> : "Nueva factura de flete"}
          </h1>
          {bill && <p className="mt-1 text-xs text-(--ink-muted)">Capturada por {(bill.created_by && people[bill.created_by]) || "—"} el {fmtDate(bill.created_at)}</p>}
        </div>
        <div className="flex items-center gap-2">
          {bill?.status === "cancelada" && <Badge tone="danger">{tr("Cancelada")}</Badge>}
          {bill && !readOnly && <Button size="sm" variant="ghost" onClick={() => setCancelling(true)}>{tr("Cancelar factura")}</Button>}
          {!readOnly && <Button size="sm" onClick={submit} disabled={pending}>{pending ? "Guardando…" : tr("Guardar")}</Button>}
        </div>
      </div>
      {bill?.status === "cancelada" && <Alert tone="danger">Cancelada el {fmtDate(bill.cancelled_at)} por {(bill.cancelled_by && people[bill.cancelled_by]) || "—"}: {bill.cancel_reason}</Alert>}
      {f.sipl_id && (
        <Alert tone="info">
          Esta factura se aplica al costo aterrizado de la{" "}
          <Link href={`/erp/purchases/sipl/${f.sipl_id}`} className="font-medium underline">{siplLabel ?? "SIPL"}</Link>. Al guardar se reparte entre sus placas según la cantidad recibida.
        </Alert>
      )}

      <Card className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2">
          <p className="mb-1.5 text-sm font-medium text-(--ink)">{tr("Proveedor")}</p>
          {readOnly ? <p className="text-sm font-medium">{vendorOpts.find((v) => v.value === f.vendor_id)?.label ?? "—"}</p> : <Combobox label={tr("Proveedor")} value={f.vendor_id} onChange={(v) => set("vendor_id", v)} options={vendorOpts} searchable />}
        </div>
        <Field label={tr("Ubicación")} htmlFor="b-wh">
          <Select id="b-wh" value={f.warehouse_id} disabled={readOnly} onChange={(e) => set("warehouse_id", e.target.value)}>
            <option value="">—</option>
            {data.warehouses.map((w) => <option key={w.id} value={w.id}>{w.code}</option>)}
          </Select>
        </Field>
        <Field label={tr("Factura #")} htmlFor="b-inv"><Input id="b-inv" value={f.invoice_number} disabled={readOnly} onChange={(e) => set("invoice_number", e.target.value)} /></Field>
        <Field label={tr("Fecha de la factura")} htmlFor="b-date"><Input id="b-date" type="date" value={f.invoice_date} disabled={readOnly} onChange={(e) => setDated("invoice_date", e.target.value)} /></Field>
        <Field label={tr("Condiciones de pago *")} htmlFor="b-terms">
          <Select id="b-terms" value={f.payment_terms_code} disabled={readOnly} onChange={(e) => setDated("payment_terms_code", e.target.value)}>
            <option value="">{tr("Elige…")}</option>
            {data.terms.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
          </Select>
        </Field>
        <Field label={tr("Vence")} htmlFor="b-due"><Input id="b-due" type="date" value={f.due_date} disabled={readOnly} onChange={(e) => { setDueAuto(false); set("due_date", e.target.value); }} /></Field>
        <Field label={tr("Impuesto")} htmlFor="b-tax">
          <Select id="b-tax" value={f.tax_code} disabled={readOnly} onChange={(e) => set("tax_code", e.target.value)}>
            <option value="">{tr("Sin impuesto")}</option>
            {data.taxes.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
          </Select>
        </Field>
        <Field label={tr("Moneda")} htmlFor="b-cur">
          <Select id="b-cur" value={f.currency_code} disabled={readOnly} onChange={(e) => set("currency_code", e.target.value)}>
            {["MXN", "USD", "EUR"].map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
        </Field>
        {f.currency_code !== "MXN" && (
          <Field label={tr("Tipo de cambio (1 {currency_code} = MXN)", { currency_code: f.currency_code })} htmlFor="b-rate">
            <Input id="b-rate" inputMode="decimal" value={f.exchange_rate} disabled={readOnly} onChange={(e) => set("exchange_rate", e.target.value)} placeholder={data.usdRate ? String(data.usdRate) : ""} />
          </Field>
        )}
        <div className="sm:col-span-2">
          <p className="mb-1.5 text-sm font-medium text-(--ink)">{tr("Aplicar al costo aterrizado de la SIPL")}</p>
          {readOnly ? <p className="text-sm">{siplLabel ?? "—"}</p> : <Combobox label={tr("SIPL")} value={f.sipl_id} onChange={(v) => set("sipl_id", v)} options={data.sipls.map((s) => ({ value: s.id, label: s.label }))} allowClear searchable placeholder={tr("No se aplica a una SIPL")} />}
        </div>
        {f.sipl_id && (
          <Field label={tr("Parte que se reparte por arancel (MXN)")} htmlFor="b-tariff"
            hint={typed ? tr("Se calcula con los renglones «por valor» del tipo de gasto.") : tr("Lo demás se reparte por cantidad recibida (lo normal en MAYA).")}>
            <Input id="b-tariff" inputMode="decimal" value={typed ? String(Math.round(split.value * rate * 100) / 100) : f.alloc_by_tariff} disabled={readOnly || typed} onChange={(e) => set("alloc_by_tariff", e.target.value)} />
          </Field>
        )}
        <div className="flex flex-col justify-end gap-2">
          <Checkbox label={tr("Retener pago")} checked={f.hold_payment} disabled={readOnly} onChange={(e) => set("hold_payment", e.target.checked)} />
          {f.hold_payment && <Input aria-label={tr("Motivo de retención")} placeholder={tr("Motivo")} value={f.hold_reason} disabled={readOnly} onChange={(e) => set("hold_reason", e.target.value)} />}
        </div>
        <Field label={tr("Notas impresas")} htmlFor="b-pn" className="sm:col-span-2"><Textarea id="b-pn" value={f.printed_notes} disabled={readOnly} onChange={(e) => set("printed_notes", e.target.value)} /></Field>
        <Field label={tr("Notas internas")} htmlFor="b-in" className="sm:col-span-2"><Textarea id="b-in" value={f.internal_notes} disabled={readOnly} onChange={(e) => set("internal_notes", e.target.value)} /></Field>
      </Card>

      <section className="overflow-hidden rounded-2xl border border-(--border-card)">
        <div className="overflow-x-auto">
        <table className="w-full min-w-[1120px] text-xs">
          <thead className="bg-(--surface-subtle) text-(--ink-muted)">
            <tr>
              <th className="w-64 px-2 py-2 text-left font-medium">{tr("Tipo de gasto")}</th>
              <th className="px-2 py-2 text-left font-medium">{tr("Cuenta")}</th>
              <th className="px-2 py-2 text-left font-medium">{tr("Servicio")}</th>
              <th className="px-2 py-2 text-left font-medium">{tr("Descripción")}</th>
              <th className="w-20 px-2 py-2 text-right font-medium">{tr("Cant.")}</th>
              <th className="w-20 px-2 py-2 text-left font-medium">{tr("Unidad")}</th>
              <th className="w-28 px-2 py-2 text-right font-medium">{tr("Precio")}</th>
              <th className="w-28 px-2 py-2 text-right font-medium">{tr("Importe")}</th>
              <th className="w-12 px-2 py-2 text-center font-medium">{tr("IVA")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-(--border-card)">
            {rows.map((r, i) => {
              const t = typeOf(r.expense_type_code);
              const nonCost = t?.at_cost === false;
              return (
              <tr key={i}>
                <td className="px-2 py-1.5">
                  <Select aria-label={tr("Tipo de gasto")} value={r.expense_type_code} disabled={readOnly}
                    onChange={(e) => { const nt = typeOf(e.target.value); setRow(i, { expense_type_code: e.target.value, ...(nt && !nt.at_cost ? { taxable: false } : {}), ...(nt && !r.service ? { service: nt.name } : {}) }); }}>
                    <option value="">{tr("Sin tipo")}</option>
                    {data.expenseTypes.filter((x) => x.is_active || x.code === r.expense_type_code).map((x) => <option key={x.code} value={x.code}>{x.name}</option>)}
                  </Select>
                  {t && <span className="mt-1 block text-[11px] text-(--ink-muted)">{t.at_cost ? tr(ALLOCATION_LABEL[t.allocation ?? "m2"]) : tr("No va al costo: se acredita")}</span>}
                </td>
                <td className="px-2 py-1.5"><Input aria-label={tr("Cuenta")} list="bill-accounts" value={r.account_name} disabled={readOnly} onChange={(e) => setRow(i, { account_name: e.target.value })} /></td>
                <td className="px-2 py-1.5"><Input aria-label={tr("Servicio")} value={r.service} disabled={readOnly} onChange={(e) => setRow(i, { service: e.target.value })} /></td>
                <td className="px-2 py-1.5"><Input aria-label={tr("Descripción")} value={r.description} disabled={readOnly} onChange={(e) => setRow(i, { description: e.target.value })} /></td>
                <td className="px-2 py-1.5"><Input aria-label={tr("Cantidad")} inputMode="decimal" className="text-right" value={r.qty} disabled={readOnly} onChange={(e) => setRow(i, { qty: e.target.value })} /></td>
                <td className="px-2 py-1.5">
                  <Select aria-label={tr("Unidad")} value={r.unit_code} disabled={readOnly} onChange={(e) => setRow(i, { unit_code: e.target.value })}>
                    <option value="">—</option>
                    {data.units.map((u) => <option key={u} value={u}>{u}</option>)}
                  </Select>
                </td>
                <td className="px-2 py-1.5"><Input aria-label={tr("Precio")} inputMode="decimal" className="text-right" value={r.unit_price} disabled={readOnly} onChange={(e) => setRow(i, { unit_price: e.target.value })} /></td>
                <td className="px-2 py-1.5 text-right tabular-nums">{n(r.unit_price) ? money(n(r.qty) * n(r.unit_price), f.currency_code) : ""}</td>
                <td className="px-2 py-1.5 text-center"><input type="checkbox" aria-label={tr("Lleva IVA")} checked={r.taxable && !nonCost} disabled={readOnly || nonCost} onChange={(e) => setRow(i, { taxable: e.target.checked })} className="size-4 accent-(--maya-neutral-black)" /></td>
              </tr>
              );
            })}
          </tbody>
        </table>
        </div>
        <datalist id="bill-accounts">
          <option value="501.001 - Costo Logístico" />
          <option value="500.002 - Compras de Importación" />
        </datalist>
        <div className="flex flex-wrap items-start justify-between gap-4 border-t border-(--border-card) px-4 py-3 text-sm">
          {!readOnly ? <Button size="sm" variant="ghost" onClick={() => setRows((r) => [...r, ...Array.from({ length: 5 }, emptyLine)])}>{tr("+ 5 renglones")}</Button> : <span />}
          <dl className="grid grid-cols-[auto_auto] gap-x-6 gap-y-1 text-right tabular-nums">
            <dt className="text-(--ink-muted)">{tr("Subtotal")}</dt><dd>{money(totals.sub, f.currency_code)}</dd>
            <dt className="text-(--ink-muted)">{tr("Impuesto")}</dt><dd>{money(totals.tax, f.currency_code)}</dd>
            <dt className="font-semibold">{tr("Total")}</dt><dd className="font-semibold">{money(totals.total, f.currency_code)}</dd>
            {f.currency_code !== "MXN" && rate > 0 && <><dt className="text-(--ink-muted)">{tr("Total en MXN")}</dt><dd>{money(totals.total * rate, "MXN")}</dd></>}
          </dl>
          {typed && f.sipl_id && (
            <dl className="grid w-full grid-cols-[auto_auto] gap-x-6 gap-y-1 border-t border-(--border-card) pt-2 text-xs tabular-nums sm:w-auto sm:border-0 sm:pt-0">
              <dt className="text-(--ink-muted)">{tr("Al costo, por m² recibido")}</dt><dd className="text-right">{money(split.m2 + split.untyped, f.currency_code)}</dd>
              <dt className="text-(--ink-muted)">{tr("Al costo, por valor (arancel)")}</dt><dd className="text-right">{money(split.value, f.currency_code)}</dd>
              <dt className="text-(--ink-muted)">{tr("Se acredita (IVA de importación)")}</dt><dd className="text-right">{money(split.nonCost, f.currency_code)}</dd>
            </dl>
          )}
        </div>
      </section>
      <p className="text-xs text-(--ink-muted)">{tr("Al costo aterrizado entra el subtotal sin IVA, en pesos, menos lo que se acredita (IVA de importación). Los pagos se registran en la tarjeta «Pagos».")}</p>

      <Dialog
        open={cancelling}
        onClose={() => setCancelling(false)}
        title={tr("Cancelar factura")}
        description={f.sipl_id ? tr("Se quita del costo aterrizado y las placas de la SIPL se recalculan.") : undefined}
        footer={<><Button variant="ghost" onClick={() => setCancelling(false)}>{tr("Regresar")}</Button><Button variant="danger" disabled={pending || !reason.trim()} onClick={doCancel}>{tr("Cancelar factura")}</Button></>}
      >
        <Field label={tr("Motivo")} htmlFor="b-reason"><Textarea id="b-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </Dialog>
    </div>
  );
}
