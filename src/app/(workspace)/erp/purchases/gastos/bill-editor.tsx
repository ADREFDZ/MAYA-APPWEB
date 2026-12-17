"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import {
  Badge, Button, Checkbox, cn, Combobox, Dialog, DocColumn, DocColumns, DocField, DocSub, Field, Input, Label, LineField, MenuItem, MoreMenu,
  Notice, NoticeStack, NUM_INPUT, PageHeader, SaveBar, Select, Textarea, Totals, useToast, type TotalRow,
} from "@/components/ui";
import { money } from "../../sales/shared";
import { cancelBill, saveBill } from "../actions";
import { ALLOCATION_LABEL, fmtDate, supplierName, today, type BillLine, type BillRow } from "../shared";
import type { BillEditorData } from "./editor-data";
import { useTr } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

/** Tarjeta del documento (mismo molde que el pedido). */
const CARD = "min-w-0 rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)";
/** Columnas de un renglón cuando la tarjeta es ancha: tipo y cuenta · concepto · cant. · unidad · precio · importe · IVA. */
const LINE_GRID = "@3xl:grid @3xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1.5fr)_4.5rem_6.5rem_7rem_6.5rem_4rem] @3xl:gap-x-3";
const LINK = "font-medium text-(--ink) underline decoration-(--border-card) underline-offset-4 hover:decoration-(--ink)";

type LineForm = { expense_type_code: string; account_name: string; service: string; description: string; qty: string; unit_code: string; unit_price: string; taxable: boolean };
const emptyLine = (): LineForm => ({ expense_type_code: "", account_name: "", service: "", description: "", qty: "1", unit_code: "", unit_price: "", taxable: true });
const n = (v: string) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const amountOf = (r: LineForm) => Math.round(n(r.qty) * n(r.unit_price) * 100) / 100;

const headOf = (bill: BillRow | null, data: BillEditorData, presetSipl: string | null) => ({
  bill_kind: bill?.bill_kind ?? "flete",
  vendor_id: bill?.vendor_id ?? (null as string | null),
  warehouse_id: bill?.warehouse_id ?? data.warehouses[0]?.id ?? "",
  invoice_number: bill?.invoice_number ?? "",
  invoice_date: bill?.invoice_date ?? today(),
  due_date: bill?.due_date ?? "",
  payment_terms_code: bill?.payment_terms_code ?? "",
  tax_code: bill?.tax_code ?? (data.taxes.find((t) => t.code === "IVA16")?.code ?? ""),
  currency_code: bill?.currency_code ?? "MXN",
  exchange_rate: bill ? String(bill.exchange_rate) : "",
  sipl_id: bill?.sipl_id ?? presetSipl ?? (null as string | null),
  alloc_by_tariff: bill ? String(bill.alloc_by_tariff) : "0",
  hold_payment: bill?.hold_payment ?? false,
  hold_reason: bill?.hold_reason ?? "",
  printed_notes: bill?.printed_notes ?? "",
  internal_notes: bill?.internal_notes ?? "",
});
const rowsOf = (lines: BillLine[]): LineForm[] =>
  lines.length
    ? lines.map((l) => ({ expense_type_code: l.expense_type_code ?? "", account_name: l.account_name ?? "", service: l.service ?? "", description: l.description ?? "", qty: String(l.qty), unit_code: l.unit_code ?? "", unit_price: String(l.unit_price), taxable: l.taxable }))
    : [emptyLine()];

/**
 * Factura de gasto (flete, maniobras, agente…) con el molde de documento: datos, renglones y resumen.
 * Ligada a una SIPL, su subtotal en pesos entra al costo aterrizado de las placas. Los pagos van en `rest`.
 */
export function BillEditor({ bill, lines, data, canManage, presetSipl, people, rest }: {
  bill: BillRow | null; lines: BillLine[]; data: BillEditorData; canManage: boolean; presetSipl: string | null; people: Record<string, string>; rest?: React.ReactNode;
}) {
  const tr = useTr(ERP_PURCHASES);
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const cancelled = bill?.status === "cancelada";
  const readOnly = !canManage || cancelled;
  const [f, setF] = useState(() => headOf(bill, data, presetSipl));
  const [rows, setRows] = useState<LineForm[]>(() => rowsOf(lines));
  const [initial] = useState(() => JSON.stringify([headOf(bill, data, presetSipl), rowsOf(lines)]));
  const dirty = !!bill && !readOnly && JSON.stringify([f, rows]) !== initial;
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
  const discard = () => {
    setF(headOf(bill, data, presetSipl));
    setRows(rowsOf(lines));
    setDueAuto(!bill?.due_date);
  };

  const taxRate = data.taxes.find((t) => t.code === f.tax_code)?.rate ?? 0;
  const used = rows.filter((r) => r.description.trim() || r.service.trim() || n(r.unit_price) !== 0);
  const totals = useMemo(() => {
    const sub = used.reduce((t, r) => t + amountOf(r), 0);
    const taxable = used.filter((r) => r.taxable).reduce((t, r) => t + amountOf(r), 0);
    const tax = Math.round(taxable * taxRate * 100) / 100;
    return { sub, tax, total: sub + tax };
  }, [used, taxRate]);
  const rate = f.currency_code === "MXN" ? 1 : n(f.exchange_rate);
  // Tipos de gasto: lo que va al costo por m², por valor (arancel) y lo que se acredita (IVA de importación).
  const typeOf = (code: string) => data.expenseTypes.find((t) => t.code === code) ?? null;
  const typed = used.some((r) => r.expense_type_code);
  const split = useMemo(() => {
    let m2 = 0, value = 0, igi = 0, nonCost = 0, untyped = 0;
    for (const r of used) {
      const t = data.expenseTypes.find((x) => x.code === r.expense_type_code);
      if (!t) untyped += amountOf(r);
      else if (!t.at_cost) nonCost += amountOf(r);
      else if (t.allocation === "valor") value += amountOf(r);
      else if (t.allocation === "igi") igi += amountOf(r);
      else m2 += amountOf(r);
    }
    return { m2, value, igi, nonCost, untyped };
  }, [used, data.expenseTypes]);
  const vendorOpts = data.suppliers.map((s) => ({ value: s.id, label: s.name + (s.kind === "servicios" ? "" : ` (${tr("inventario")})`) }));
  const vendorLabel = vendorOpts.find((v) => v.value === f.vendor_id)?.label ?? (bill ? supplierName(bill.accounts) : "—");
  const siplLabel = data.sipls.find((s) => s.id === f.sipl_id)?.label ?? (bill?.supplier_invoices ? `SIPL ${bill.supplier_invoices.folio}` : null);
  const termsName = data.terms.find((t) => t.code === f.payment_terms_code)?.name;
  const taxName = data.taxes.find((t) => t.code === f.tax_code)?.name;
  const whCode = data.warehouses.find((w) => w.id === f.warehouse_id)?.code ?? bill?.warehouses?.code;
  const tariffMxn = typed ? Math.round(split.value * rate * 100) / 100 : n(f.alloc_by_tariff);
  const cur = f.currency_code;
  const who = (id: string | null) => (id && people[id]) || "—";

  const submit = () =>
    start(async () => {
      const r = await saveBill(bill?.id ?? null, {
        ...f,
        exchange_rate: f.currency_code === "MXN" ? 1 : f.exchange_rate,
        alloc_by_tariff: f.sipl_id ? (typed ? tariffMxn : f.alloc_by_tariff || 0) : 0,
        lines: used.map((x) => ({ ...x, unit_code: x.unit_code || null, expense_type_code: x.expense_type_code || null, taxable: typeOf(x.expense_type_code)?.at_cost === false ? false : x.taxable })),
      });
      if (!r.ok) return void toast.error(r.error);
      toast.ok(f.sipl_id ? tr("Factura guardada: el costo aterrizado de la SIPL se recalculó") : tr("Factura guardada"));
      if (!bill) router.push(`/erp/purchases/gastos/${r.data!.id}`);
      else router.refresh();
    });
  const doCancel = () =>
    start(async () => {
      const r = await cancelBill(bill!.id, reason);
      if (!r.ok) return void toast.error(r.error);
      setCancelling(false);
      toast.ok(tr("Factura cancelada"));
      router.refresh();
    });

  const totalRows: TotalRow[] = [
    { key: "sub", label: tr("Subtotal"), value: money(totals.sub, cur) },
    { key: "tax", label: taxName ?? tr("Impuesto"), value: money(totals.tax, cur) },
    { key: "total", label: tr("Total"), value: money(totals.total, cur), kind: "total" },
    ...(cur !== "MXN" && rate > 0 ? [{ key: "mxn", label: tr("Total en MXN"), value: money(totals.total * rate, "MXN"), kind: "muted" as const }] : []),
  ];
  const landedRows: TotalRow[] = typed
    ? [
        { key: "m2", label: tr("Al costo, por m² recibido"), value: money(split.m2 + split.untyped, cur) },
        { key: "val", label: tr("Al costo, por valor (arancel)"), value: money(split.value, cur) },
        ...(split.igi > 0 ? [{ key: "igi", label: tr("Al costo, IGI por fracción"), value: money(split.igi, cur) }] : []),
        { key: "non", label: tr("Se acredita (IVA de importación)"), value: money(split.nonCost, cur), kind: "muted" },
      ]
    : [
        { key: "m2", label: tr("Al costo, por m² recibido"), value: money(Math.max(totals.sub * rate - tariffMxn, 0), "MXN") },
        { key: "val", label: tr("Al costo, por valor (arancel)"), value: money(tariffMxn, "MXN") },
      ];

  return (
    <div className="space-y-5">
      <PageHeader
        back={{ href: "/erp/purchases/gastos", label: tr("Facturas de fletes") }}
        title={bill ? <>{tr("Factura")} <span className="tabular-nums">{bill.invoice_number || tr("sin número")}</span></> : tr("Nueva factura de flete")}
        status={bill && (cancelled ? <Badge tone="danger">{tr("Cancelada")}</Badge> : f.hold_payment ? <Badge tone="warning">{tr("Pago retenido")}</Badge> : null)}
        lead={bill ? <>{supplierName(bill.accounts)} · {tr("Transacción {folio}", { folio: bill.folio })} · {fmtDate(bill.invoice_date)}</> : tr("Flete, maniobras o servicios de un proveedor. Ligada a una SIPL, entra al costo de sus placas.")}
        actions={
          <>
            {bill && !readOnly && (
              <MoreMenu label={tr("Más acciones de la factura")}>
                {() => <MenuItem tone="danger" onClick={() => setCancelling(true)}>{tr("Cancelar factura")}</MenuItem>}
              </MoreMenu>
            )}
            {!bill && !readOnly && (
              <div className="max-sm:order-first max-sm:w-full max-sm:[&>*]:w-full">
                <Button onClick={submit} disabled={pending || used.length === 0}>{pending ? tr("Guardando…") : tr("Guardar factura")}</Button>
              </div>
            )}
          </>
        }
      />

      <NoticeStack max={1}>
        {cancelled && bill && (
          <Notice tone="danger" title={tr("Factura cancelada")}>
            {tr("El {date} por {name}.", { date: fmtDate(bill.cancelled_at), name: who(bill.cancelled_by) })} {bill.cancel_reason}
          </Notice>
        )}
        {!cancelled && f.hold_payment && (
          <Notice tone="warning" title={tr("Pago retenido")}>{f.hold_reason || tr("No se le aplican pagos hasta quitar la retención.")}</Notice>
        )}
      </NoticeStack>

      <DocColumns>
        <DocColumn>
          {/* Datos de la factura */}
          <section className={cn(CARD, "max-lg:order-1")}>
            <h2 className="px-5 pb-1 pt-4 text-base font-medium text-(--ink)">{tr("Datos de la factura")}</h2>
            {readOnly ? (
              <dl className="grid gap-x-8 gap-y-5 px-5 pb-5 pt-3 sm:grid-cols-2">
                <DocField label={tr("Proveedor")}>
                  {vendorLabel}
                  <DocSub>{whCode ? tr("Ubicación {code}", { code: whCode }) : null}</DocSub>
                </DocField>
                <DocField label={tr("Factura")}>
                  {f.invoice_number || "—"}
                  <DocSub>{[fmtDate(f.invoice_date), termsName, f.due_date ? tr("vence {date}", { date: fmtDate(f.due_date) }) : null].filter(Boolean).join(" · ")}</DocSub>
                </DocField>
                <DocField label={tr("Moneda")}>
                  {cur}
                  <DocSub>{cur !== "MXN" && rate > 0 ? tr("1 {cur} = {rate} MXN", { cur, rate: String(rate) }) : null}</DocSub>
                </DocField>
                <DocField label={tr("Costo aterrizado")}>
                  {f.sipl_id ? <Link href={`/erp/purchases/sipl/${f.sipl_id}`} className={LINK}>{siplLabel ?? "SIPL"}</Link> : tr("No se aplica a una SIPL")}
                </DocField>
                {bill && (
                  <DocField label={tr("Capturó")}>
                    {who(bill.created_by)}
                    <DocSub>{fmtDate(bill.created_at)}</DocSub>
                  </DocField>
                )}
                {(f.printed_notes || f.internal_notes) && (
                  <DocField label={tr("Notas")} className="sm:col-span-2">
                    {f.printed_notes && <span className="block whitespace-pre-line text-table font-normal">{f.printed_notes}</span>}
                    {f.internal_notes && <DocSub><span className="whitespace-pre-line">{tr("Internas: {text}", { text: f.internal_notes })}</span></DocSub>}
                  </DocField>
                )}
              </dl>
            ) : (
              <div className="grid gap-4 px-5 pb-5 pt-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <Label>{tr("Proveedor")}</Label>
                  <Combobox label={tr("Proveedor")} value={f.vendor_id} onChange={(v) => set("vendor_id", v)} options={vendorOpts} searchable />
                </div>
                <Field label={tr("Factura #")} htmlFor="b-inv"><Input id="b-inv" value={f.invoice_number} onChange={(e) => set("invoice_number", e.target.value)} /></Field>
                <Field label={tr("Fecha de la factura")} htmlFor="b-date"><Input id="b-date" type="date" value={f.invoice_date} onChange={(e) => setDated("invoice_date", e.target.value)} /></Field>
                <Field label={tr("Condiciones de pago *")} htmlFor="b-terms">
                  <Select id="b-terms" value={f.payment_terms_code} onChange={(e) => setDated("payment_terms_code", e.target.value)}>
                    <option value="">{tr("Elige…")}</option>
                    {data.terms.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
                  </Select>
                </Field>
                <Field label={tr("Vence")} htmlFor="b-due" hint={dueAuto && f.due_date ? tr("Según las condiciones de pago.") : undefined}>
                  <Input id="b-due" type="date" value={f.due_date} onChange={(e) => { setDueAuto(false); set("due_date", e.target.value); }} />
                </Field>
                <Field label={tr("Moneda")} htmlFor="b-cur">
                  <Select id="b-cur" value={f.currency_code} onChange={(e) => set("currency_code", e.target.value)}>
                    {["MXN", "USD", "EUR"].map((c) => <option key={c} value={c}>{c}</option>)}
                  </Select>
                </Field>
                {f.currency_code !== "MXN" ? (
                  <Field label={tr("Tipo de cambio (1 {currency_code} = MXN)", { currency_code: f.currency_code })} htmlFor="b-rate">
                    <Input id="b-rate" inputMode="decimal" value={f.exchange_rate} onChange={(e) => set("exchange_rate", e.target.value)} placeholder={f.currency_code === "USD" && data.usdRate ? String(data.usdRate) : ""} />
                  </Field>
                ) : (
                  <Field label={tr("Impuesto")} htmlFor="b-tax">
                    <Select id="b-tax" value={f.tax_code} onChange={(e) => set("tax_code", e.target.value)}>
                      <option value="">{tr("Sin impuesto")}</option>
                      {data.taxes.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
                    </Select>
                  </Field>
                )}
                {f.currency_code !== "MXN" && (
                  <Field label={tr("Impuesto")} htmlFor="b-tax">
                    <Select id="b-tax" value={f.tax_code} onChange={(e) => set("tax_code", e.target.value)}>
                      <option value="">{tr("Sin impuesto")}</option>
                      {data.taxes.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
                    </Select>
                  </Field>
                )}
                <Field label={tr("Ubicación")} htmlFor="b-wh">
                  <Select id="b-wh" value={f.warehouse_id} onChange={(e) => set("warehouse_id", e.target.value)}>
                    <option value="">—</option>
                    {data.warehouses.map((w) => <option key={w.id} value={w.id}>{w.code}</option>)}
                  </Select>
                </Field>
                <div className="sm:col-span-2">
                  <Label>{tr("Aplicar al costo aterrizado de la SIPL")}</Label>
                  <Combobox label={tr("Aplicar al costo aterrizado de la SIPL")} value={f.sipl_id} onChange={(v) => set("sipl_id", v)} options={data.sipls.map((s) => ({ value: s.id, label: s.label }))} allowClear searchable placeholder={tr("No se aplica a una SIPL")} />
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Checkbox label={tr("Retener pago")} checked={f.hold_payment} onChange={(e) => set("hold_payment", e.target.checked)} />
                  {f.hold_payment && <Input aria-label={tr("Motivo de retención")} placeholder={tr("Motivo")} value={f.hold_reason} onChange={(e) => set("hold_reason", e.target.value)} />}
                </div>
                <Field label={tr("Notas impresas")} htmlFor="b-pn"><Textarea id="b-pn" value={f.printed_notes} onChange={(e) => set("printed_notes", e.target.value)} /></Field>
                <Field label={tr("Notas internas")} htmlFor="b-in"><Textarea id="b-in" value={f.internal_notes} onChange={(e) => set("internal_notes", e.target.value)} /></Field>
              </div>
            )}
          </section>

          {/* Renglones: compactos cuando la tarjeta es angosta (menú abierto o celular) */}
          <section className={cn(CARD, "@container max-lg:order-3")}>
            <h2 className="px-5 pb-2 pt-4 text-base font-medium text-(--ink)">{tr("Renglones")}</h2>
            <div className={cn(LINE_GRID, "hidden border-b border-(--border-card) px-5 pb-2 text-xs text-(--ink-muted)")}>
              <span>{tr("Tipo de gasto y cuenta")}</span>
              <span>{tr("Concepto")}</span>
              <span className="text-right">{tr("Cant.")}</span>
              <span>{tr("Unidad")}</span>
              <span className="text-right">{tr("Precio ({cur})", { cur })}</span>
              <span className="text-right">{tr("Importe")}</span>
              <span className="text-center">{tr("IVA")}</span>
            </div>
            {readOnly && used.length === 0 ? (
              <p className="px-5 py-5 text-table text-(--ink-muted)">{tr("Sin renglones.")}</p>
            ) : (
              <ul className="divide-y divide-(--border-card)">
                {(readOnly ? used : rows).map((r, i) => {
                  const t = typeOf(r.expense_type_code);
                  const nonCost = t?.at_cost === false;
                  const typeHint = t ? (t.at_cost ? tr(ALLOCATION_LABEL[t.allocation ?? "m2"]) : tr("No va al costo: se acredita")) : null;
                  if (readOnly) {
                    const typeLine = [t?.name ?? tr("Sin tipo"), r.account_name].filter(Boolean).join(" · ");
                    return (
                      <li key={i} className="px-5 py-3.5 text-table">
                        {/* Angosta: concepto e importe arriba, lo demás en una línea gris */}
                        <div className="@3xl:hidden">
                          <div className="flex items-baseline justify-between gap-4">
                            <p className="min-w-0 font-medium text-(--ink)">{r.service || r.description || "—"}</p>
                            <p className="shrink-0 font-medium tabular-nums text-(--ink)">{money(amountOf(r), cur)}</p>
                          </div>
                          {r.service && r.description && <p className="text-xs text-(--ink-muted)">{r.description}</p>}
                          <p className="mt-1 text-xs text-(--ink-muted)">
                            {[typeLine, tr("{qty} {unit} × {price}", { qty: r.qty, unit: r.unit_code, price: money(n(r.unit_price), cur) }), r.taxable && !nonCost ? tr("Lleva IVA") : null].filter(Boolean).join(" · ")}
                          </p>
                        </div>
                        {/* Ancha: una columna por dato */}
                        <div className={cn(LINE_GRID, "hidden @3xl:items-baseline")}>
                          <div className="min-w-0 text-xs text-(--ink-muted)">{typeLine}</div>
                          <div className="min-w-0">
                            <p className="font-medium text-(--ink)">{r.service || r.description || "—"}</p>
                            {r.service && r.description && <p className="text-xs text-(--ink-muted)">{r.description}</p>}
                          </div>
                          <div className="text-right tabular-nums">{r.qty}</div>
                          <div className="text-(--ink-muted)">{r.unit_code || "—"}</div>
                          <div className="text-right tabular-nums">{money(n(r.unit_price), cur)}</div>
                          <div className="text-right font-medium tabular-nums">{money(amountOf(r), cur)}</div>
                          <div className="text-center text-xs text-(--ink-muted)">{r.taxable && !nonCost ? "✓" : "—"}</div>
                        </div>
                      </li>
                    );
                  }
                  return (
                    <li key={i} className={cn("grid gap-3 px-5 py-3.5 @xl:grid-cols-2 @3xl:items-start", LINE_GRID)}>
                      <div className="min-w-0 space-y-2">
                        <LineField label={tr("Tipo de gasto")}>
                          <Select aria-label={tr("Tipo de gasto")} value={r.expense_type_code} className="h-9"
                            onChange={(e) => { const nt = typeOf(e.target.value); setRow(i, { expense_type_code: e.target.value, ...(nt && !nt.at_cost ? { taxable: false } : {}), ...(nt && !r.service ? { service: nt.name } : {}) }); }}>
                            <option value="">{tr("Sin tipo")}</option>
                            {data.expenseTypes.filter((x) => x.is_active || x.code === r.expense_type_code).map((x) => <option key={x.code} value={x.code}>{x.name}</option>)}
                          </Select>
                        </LineField>
                        <Input aria-label={tr("Cuenta")} placeholder={tr("Cuenta")} list="bill-accounts" value={r.account_name} onChange={(e) => setRow(i, { account_name: e.target.value })} className="h-9 text-sm" />
                        {typeHint && <p className="text-xs text-(--ink-muted)">{typeHint}</p>}
                      </div>
                      <div className="min-w-0 space-y-2">
                        <LineField label={tr("Concepto")}>
                          <Input aria-label={tr("Servicio")} placeholder={tr("Servicio")} value={r.service} onChange={(e) => setRow(i, { service: e.target.value })} className="h-9 text-sm" />
                        </LineField>
                        <Input aria-label={tr("Descripción")} placeholder={tr("Descripción")} value={r.description} onChange={(e) => setRow(i, { description: e.target.value })} className="h-9 text-sm" />
                      </div>
                      {/* En celular: tres campos en fila; en escritorio cada uno es su columna */}
                      <div className="grid grid-cols-3 gap-2 @xl:col-span-2 @3xl:contents">
                        <LineField label={tr("Cantidad")}>
                          <Input aria-label={tr("Cantidad")} type="number" inputMode="decimal" min="0" step="0.01" value={r.qty} onChange={(e) => setRow(i, { qty: e.target.value })} className={NUM_INPUT} />
                        </LineField>
                        <LineField label={tr("Unidad")}>
                          <Select aria-label={tr("Unidad")} value={r.unit_code} onChange={(e) => setRow(i, { unit_code: e.target.value })} className="h-9">
                            <option value="">—</option>
                            {data.units.map((u) => <option key={u} value={u}>{u}</option>)}
                          </Select>
                        </LineField>
                        <LineField label={tr("Precio")}>
                          <Input aria-label={tr("Precio")} type="number" inputMode="decimal" step="0.01" value={r.unit_price} onChange={(e) => setRow(i, { unit_price: e.target.value })} className={NUM_INPUT} />
                        </LineField>
                      </div>
                      <div className="flex items-center justify-between gap-3 @xl:col-span-2 @3xl:contents">
                        <p className="text-table font-medium tabular-nums text-(--ink) @3xl:pt-2 @3xl:text-right">
                          <span className="mr-2 text-xs font-normal text-(--ink-muted) @3xl:hidden">{tr("Importe")}</span>
                          {money(amountOf(r), cur)}
                        </p>
                        <div className="flex items-center gap-1 @3xl:h-9 @3xl:justify-center">
                          <Checkbox label={<span className="@3xl:sr-only">{tr("Lleva IVA")}</span>} checked={r.taxable && !nonCost} disabled={nonCost} onChange={(e) => setRow(i, { taxable: e.target.checked })} />
                          {rows.length > 1 && (
                            <Button size="icon" variant="ghost" aria-label={tr("Quitar renglón")} title={tr("Quitar renglón")} onClick={() => setRows((x) => x.filter((_, j) => j !== i))} className="size-8 text-(--ink-muted)">×</Button>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {!readOnly && (
              <div className="border-t border-(--border-card) px-5 py-3">
                <Button size="sm" variant="secondary" onClick={() => setRows((r) => [...r, emptyLine()])}>{tr("Agregar renglón")}</Button>
              </div>
            )}
            <datalist id="bill-accounts">
              <option value="501.001 - Costo Logístico" />
              <option value="500.002 - Compras de Importación" />
            </datalist>
          </section>

          {rest && <div className="space-y-5 max-lg:order-4">{rest}</div>}
        </DocColumn>

        <DocColumn sticky>
          <section className={cn(CARD, "max-lg:order-2")}>
            <h2 className="px-5 pb-1 pt-4 text-base font-medium text-(--ink)">{tr("Resumen")}</h2>
            <div className="px-5 pb-5 pt-2">
              <Totals rows={totalRows} />
            </div>
            {f.sipl_id && (
              <div className="border-t border-(--border-card) px-5 pb-5 pt-4">
                <h3 className="text-sm font-medium text-(--ink)">{tr("Costo aterrizado")}</h3>
                <p className="mt-0.5 text-xs text-(--ink-muted)">
                  {readOnly ? tr("Se reparte entre las placas de la") : tr("Al guardar se reparte entre las placas de la")} <Link href={`/erp/purchases/sipl/${f.sipl_id}`} className={LINK}>{siplLabel ?? "SIPL"}</Link>.
                </p>
                <Totals rows={landedRows} className="mt-3" />
                {!typed && !readOnly && (
                  <Field label={tr("Parte que se reparte por arancel (MXN)")} htmlFor="b-tariff" hint={tr("Lo demás se reparte por cantidad recibida (lo normal en MAYA).")} className="mt-4">
                    <Input id="b-tariff" type="number" inputMode="decimal" min="0" step="0.01" value={f.alloc_by_tariff} onChange={(e) => set("alloc_by_tariff", e.target.value)} className={NUM_INPUT} />
                  </Field>
                )}
                <p className="mt-3 text-xs text-(--ink-muted)">{tr("Entra el subtotal sin IVA, en pesos, menos lo que se acredita.")}</p>
              </div>
            )}
          </section>
        </DocColumn>
      </DocColumns>

      <SaveBar changes={dirty} onSave={submit} onDiscard={discard} saving={pending} saveLabel={tr("Guardar factura")} />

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
