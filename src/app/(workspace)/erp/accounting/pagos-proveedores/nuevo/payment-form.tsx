"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { Alert, Badge, Button, cn, Combobox, Field, FieldError, Input, SegmentedControl, Select, Textarea, useToast } from "@/components/ui";
import { money } from "../../../sales/shared";
import { fmtDate, today } from "../../../purchases/shared";
import { createSupplierPayment, loadPayables } from "../actions";
import { METHODS, METHOD_LABEL, advanceLink, type OpenDoc, type PayMethod, type Payables } from "../shared";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import type { ScheduledPayment } from "@/lib/erp/scheduled-payments";

export type FormData = {
  suppliers: { id: string; name: string; country: string }[];
  banks: { id: string; bank_name: string; currency_code: string; account_number: string | null; ledger_account: string | null }[];
  rates: Record<string, number | null>;
  pos: { id: string; folio: string; supplier_id: string; currency_code: string; status: string }[];
  sipls: { id: string; folio: string; supplier_id: string; label: string }[];
  /** Pagos programados abiertos (ADR-120). */
  scheduled: ScheduledPayment[];
};
type Preset = { supplier_id: string | null; po_id: string | null; sipl_id: string | null; doc: { doc_type: "sipl" | "gasto"; id: string } | null; scheduled_id: string | null };
const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: string) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const key = (d: Pick<OpenDoc, "doc_type" | "id">) => `${d.doc_type}:${d.id}`;

/** Pago a proveedor: banco → facturas abiertas en esa moneda → lo que sobra es anticipo ligado a OC o SIPL. */
export function PaymentForm({ data, preset }: { data: FormData; preset: Preset }) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_PURCHASES);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [supplier, setSupplier] = useState<string | null>(preset.supplier_id);
  const [bankId, setBankId] = useState<string>("");
  const [paidOn, setPaidOn] = useState(today());
  const [method, setMethod] = useState<PayMethod>("transferencia");
  const [reference, setReference] = useState("");
  const [amount, setAmount] = useState("");
  const [rate, setRate] = useState("");
  const [notes, setNotes] = useState("");
  const [payables, setPayables] = useState<Payables | null>(null);
  const [loading, setLoading] = useState(false);
  const [apply, setApply] = useState<Record<string, string>>({});
  const [linkKind, setLinkKind] = useState<"oc" | "sipl">(preset.sipl_id ? "sipl" : "oc");
  const [poId, setPoId] = useState<string | null>(preset.po_id);
  const [siplId, setSiplId] = useState<string | null>(preset.sipl_id);
  const presetSched = data.scheduled.find((x) => x.id === preset.scheduled_id) ?? null;
  const [schedId, setSchedId] = useState<string | null>(presetSched?.id ?? null);

  const bank = data.banks.find((b) => b.id === bankId) ?? null;
  const currency = bank?.currency_code ?? null;
  const supplierPos = data.pos.filter((p) => p.supplier_id === supplier);
  const presetPo = data.pos.find((p) => p.id === preset.po_id);
  // Pagos programados del proveedor en la moneda del banco: el pago puede cubrir uno y lo cierra.
  const schedOptions = data.scheduled.filter((x) => x.supplier_id === supplier && x.currency_code === currency);
  const sched = schedOptions.find((x) => x.id === schedId) ?? null;
  const docName = (x: ScheduledPayment) =>
    x.po_id ? `OC ${data.pos.find((p) => p.id === x.po_id)?.folio ?? ""}` : `SIPL ${data.sipls.find((p) => p.id === x.sipl_id)?.folio ?? ""}`;
  const pickSched = (id: string | null) => {
    setSchedId(id);
    const x = data.scheduled.find((y) => y.id === id);
    if (!x) return;
    setAmount(String(Number(x.amount)));
    if (x.po_id) { setLinkKind("oc"); setPoId(x.po_id); } else if (x.sipl_id) { setLinkKind("sipl"); setSiplId(x.sipl_id); }
  };

  // Banco sugerido: el de la moneda de la OC (anticipo) o el primero.
  useEffect(() => {
    if (bankId) return;
    const cur = presetSched?.currency_code ?? presetPo?.currency_code;
    const b = (cur && data.banks.find((x) => x.currency_code === cur)) || data.banks[0];
    if (b) setBankId(b.id);
  }, [bankId, data.banks, presetPo, presetSched]);
  // Tipo de cambio del día para la moneda del banco.
  useEffect(() => {
    setRate(currency && currency !== "MXN" && data.rates[currency] ? String(data.rates[currency]) : "");
  }, [currency, data.rates]);
  // Facturas abiertas y anticipos del proveedor en la moneda del banco.
  useEffect(() => {
    if (!supplier || !currency) return setPayables(null);
    let live = true;
    setLoading(true);
    loadPayables(supplier, currency).then((r) => {
      if (!live) return;
      setLoading(false);
      if (!r.ok) return void toast.error(r.error);
      setPayables(r.data!);
      // Si llegó desde una factura, se propone pagar su saldo.
      const d = preset.doc && r.data!.docs.find((x) => x.doc_type === preset.doc!.doc_type && x.id === preset.doc!.id);
      if (d && !d.held) {
        setApply({ [key(d)]: String(d.balance) });
        setAmount((a) => a || String(d.balance));
      } else setApply({});
      if (presetSched) setAmount((a) => a || String(Number(presetSched.amount)));
    });
    return () => { live = false; };
  }, [supplier, currency, preset.doc, presetSched, toast]);

  // Si el pago llegó para una factura de otra moneda, cambia al banco de esa moneda.
  const docMissing = preset.doc && payables && !payables.docs.some((d) => d.doc_type === preset.doc!.doc_type && d.id === preset.doc!.id);

  const applied = useMemo(() => r2(Object.values(apply).reduce((s, v) => s + num(v), 0)), [apply]);
  const total = num(amount);
  const advance = r2(total - applied);
  const over = (d: OpenDoc) => num(apply[key(d)] ?? "") > d.balance + 0.004;
  const badLines = payables?.docs.some(over) ?? false;
  const needsLink = advance > 0.004;
  const linked = linkKind === "oc" ? !!poId : !!siplId;
  const canSave = !!supplier && !!bank && total > 0 && applied <= total + 0.004 && !badLines && (!needsLink || linked) && (currency === "MXN" || num(rate) > 0);

  const save = () =>
    start(async () => {
      const r = await createSupplierPayment({
        supplier_id: supplier, bank_account_id: bankId, paid_on: paidOn, method, reference, amount, notes,
        exchange_rate: currency === "MXN" ? null : rate,
        po_id: needsLink && linkKind === "oc" ? poId : null,
        sipl_id: needsLink && linkKind === "sipl" ? siplId : null,
        scheduled_id: sched?.id ?? null,
        applications: (payables?.docs ?? []).filter((d) => num(apply[key(d)] ?? "") > 0).map((d) => ({ doc_type: d.doc_type, doc_id: d.id, amount: num(apply[key(d)]) })),
      });
      if (!r.ok) return void toast.error(r.error);
      toast.ok(sched ? tr("Pago registrado: «{c}» queda pagado", { c: sched.concept }) : needsLink ? tr("Pago registrado con anticipo") : tr("Pago registrado"));
      router.replace(`/erp/accounting/pagos-proveedores/${r.data!.id}`);
    });

  return (
    <div className="space-y-5">
      <section className="grid gap-4 rounded-2xl border border-(--border-card) p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1.5 sm:col-span-2">
          <p className="text-xs font-medium text-(--ink-muted)">{tr("Proveedor")}</p>
          <Combobox label={tr("Proveedor")} placeholder={tr("Busca el proveedor…")} searchable value={supplier}
            onChange={(id) => { setSupplier(id); setPoId(null); setSiplId(null); setSchedId(null); }}
            options={data.suppliers.map((s) => ({ value: s.id, label: s.name, hint: s.country }))} />
        </div>
        <Field label={tr("Cuenta de donde salió")} htmlFor="pp-bank">
          <Select id="pp-bank" value={bankId} onChange={(e) => setBankId(e.target.value)}>
            {data.banks.map((b) => <option key={b.id} value={b.id}>{b.bank_name} · {b.currency_code}{b.account_number ? ` · ${b.account_number.slice(-4)}` : ""}</option>)}
          </Select>
        </Field>
        <Field label={tr("Fecha del pago")} htmlFor="pp-date"><Input id="pp-date" type="date" max={today()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} /></Field>
        <Field label={tr("Método")} htmlFor="pp-method">
          <Select id="pp-method" value={method} onChange={(e) => setMethod(e.target.value as PayMethod)}>{METHODS.map((m) => <option key={m} value={m}>{tl(METHOD_LABEL[m])}</option>)}</Select>
        </Field>
        <Field label={tr("Referencia del banco")} htmlFor="pp-ref"><Input id="pp-ref" maxLength={80} value={reference} onChange={(e) => setReference(e.target.value)} placeholder={tr("Folio o rastreo")} /></Field>
        <Field label={currency ? tr("Monto pagado ({cur})", { cur: currency }) : tr("Monto pagado")} htmlFor="pp-amount"><Input id="pp-amount" inputMode="decimal" className="text-right" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        {currency && currency !== "MXN" && (
          <Field label={tr("Tipo de cambio (MXN por {cur})", { cur: currency })} htmlFor="pp-rate"><Input id="pp-rate" inputMode="decimal" className="text-right" value={rate} onChange={(e) => setRate(e.target.value)} /></Field>
        )}
        {schedOptions.length > 0 && (
          <Field label={tr("Pago programado que cubre")} htmlFor="pp-sched" className="sm:col-span-2 lg:col-span-4">
            <Select id="pp-sched" value={sched?.id ?? ""} onChange={(e) => pickSched(e.target.value || null)}>
              <option value="">{tr("Ninguno")}</option>
              {schedOptions.map((x) => <option key={x.id} value={x.id}>{x.concept} · {docName(x)} · {money(x.amount, x.currency_code)} · {fmtDate(x.due_date)}</option>)}
            </Select>
          </Field>
        )}
        {presetSched && !sched && currency && presetSched.currency_code !== currency && (
          <Alert tone="warning" className="sm:col-span-2 lg:col-span-4">{tr("El pago programado «{c}» es en {cur}: elige una cuenta en esa moneda para cerrarlo con este pago.", { c: presetSched.concept, cur: presetSched.currency_code })}</Alert>
        )}
        {bank && !bank.ledger_account && <Alert tone="warning" className="sm:col-span-2 lg:col-span-4">{tr("Esta cuenta bancaria no tiene cuenta contable: el pago se guarda, pero su póliza queda pendiente.")}</Alert>}
      </section>

      {/* Facturas abiertas */}
      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-(--ink)">{tr("Aplicar a facturas")}</h2>
        {!supplier ? (
          <p className="text-xs text-(--ink-muted)">{tr("Elige el proveedor para ver sus facturas abiertas.")}</p>
        ) : !currency ? (
          <p className="text-xs text-(--ink-muted)">{tr("Elige la cuenta bancaria para ver sus facturas abiertas en esa moneda.")}</p>
        ) : loading ? (
          <p className="text-xs text-(--ink-muted)">{tr("Cargando facturas…")}</p>
        ) : payables && payables.docs.length ? (
          <div className="overflow-x-auto rounded-2xl border border-(--border-card)">
            <table className="w-full min-w-[760px] text-xs">
              <thead className="bg-(--surface-subtle) text-(--ink-muted)">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">{tr("Factura")}</th>
                  <th className="px-3 py-2 text-left font-medium">{tr("Fecha")}</th>
                  <th className="px-3 py-2 text-left font-medium">{tr("Vence")}</th>
                  <th className="px-3 py-2 text-right font-medium">{tr("Total")}</th>
                  <th className="px-3 py-2 text-right font-medium">{tr("Saldo")}</th>
                  <th className="w-40 px-3 py-2 text-right font-medium">{tr("Aplicar")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-(--border-card)">
                {payables.docs.map((d) => (
                  <tr key={key(d)} className={cn(d.held && "opacity-60")}>
                    <td className="px-3 py-2">
                      <span className="font-medium text-(--ink)">{d.folio}</span>
                      {d.number && <span className="block text-(--ink-muted)">{tr("Factura")} {d.number}</span>}
                      {d.held && <Badge tone="warning" className="mt-1">{tr("Pago retenido")}</Badge>}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">{fmtDate(d.date)}</td>
                    <td className="whitespace-nowrap px-3 py-2">{fmtDate(d.due)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(d.total, d.currency)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(d.balance, d.currency)}</td>
                    <td className="px-3 py-2">
                      <div className="flex items-center justify-end gap-1">
                        <Input aria-label={tr("Aplicar a {folio}", { folio: d.folio })} inputMode="decimal" className={cn("w-28 text-right", over(d) && "border-danger")} disabled={d.held}
                          value={apply[key(d)] ?? ""} onChange={(e) => setApply((a) => ({ ...a, [key(d)]: e.target.value }))} />
                        {!d.held && <Button size="sm" variant="ghost" onClick={() => setApply((a) => ({ ...a, [key(d)]: String(d.balance) }))}>{tr("Todo")}</Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-(--ink-muted)">{tr("No tiene facturas abiertas en {cur}. Todo el pago quedará como anticipo.", { cur: currency ?? "" })}</p>
        )}
        {docMissing && <Alert tone="warning">{tr("La factura de origen no está en esta moneda o ya está pagada. Revisa la cuenta bancaria.")}</Alert>}
        {payables && payables.advances.length > 0 && (
          <p className="text-xs text-(--ink-muted)">
            {tr("Este proveedor ya tiene anticipos por aplicar:")}{" "}
            {payables.advances.map((a) => <span key={a.id} className="mr-2 font-medium text-(--ink)">{a.folio} · {money(a.unapplied, currency ?? "MXN")}{advanceLink(a) ? ` (${advanceLink(a)})` : ""}</span>)}
            {tr("Para usarlos, aplícalos desde la factura.")}
          </p>
        )}
      </section>

      {/* Resumen y anticipo */}
      <section className="grid gap-4 rounded-2xl border border-(--border-card) p-4 text-sm lg:grid-cols-[1fr_1.4fr]">
        <dl className="space-y-1.5">
          <div className="flex justify-between"><dt className="text-(--ink-muted)">{tr("Monto pagado")}</dt><dd className="tabular-nums">{money(total, currency ?? "MXN")}</dd></div>
          <div className="flex justify-between"><dt className="text-(--ink-muted)">{tr("Aplicado a facturas")}</dt><dd className="tabular-nums">{money(applied, currency ?? "MXN")}</dd></div>
          <div className="flex justify-between border-t border-(--border-card) pt-1.5 font-semibold"><dt>{tr("Queda como anticipo")}</dt><dd className={cn("tabular-nums", advance < 0 && "text-danger")}>{money(Math.max(advance, 0), currency ?? "MXN")}</dd></div>
          {currency && currency !== "MXN" && num(rate) > 0 && <div className="flex justify-between text-xs text-(--ink-muted)"><dt>{tr("En pesos")}</dt><dd className="tabular-nums">{money(r2(total * num(rate)), "MXN")}</dd></div>}
          {advance < -0.004 && <FieldError className="mt-0">{tr("Lo aplicado pasa del monto pagado.")}</FieldError>}
          {badLines && <FieldError className="mt-0">{tr("Una factura recibe más que su saldo.")}</FieldError>}
        </dl>
        {needsLink ? (
          <div className="space-y-3">
            <p className="text-xs text-(--ink-muted)">{tr("El anticipo se liga a lo que cubre: la OC del material, o la SIPL / embarque si es un agente aduanal o forwarder.")}</p>
            <SegmentedControl<"oc" | "sipl"> label={tr("Ligar anticipo a")} size="sm" value={linkKind} onChange={setLinkKind}
              options={[{ value: "oc", label: tr("OC del proveedor") }, { value: "sipl", label: tr("SIPL / embarque") }]} />
            {linkKind === "oc" ? (
              supplierPos.length ? (
                <Combobox label={tr("OC")} placeholder={tr("Elige la OC…")} searchable value={poId} onChange={setPoId}
                  options={supplierPos.map((p) => ({ value: p.id, label: `OC ${p.folio}`, hint: `${p.currency_code}${p.currency_code !== currency ? " ≠" : ""}` }))} />
              ) : (
                <p className="text-xs text-warning">{supplier ? tr("Este proveedor no tiene OC emitidas. Emite la OC primero o liga el anticipo a una SIPL.") : tr("Elige el proveedor.")}</p>
              )
            ) : (
              <Combobox label={tr("SIPL / embarque")} placeholder={tr("Busca por SIPL, contenedor o proveedor…")} searchable value={siplId} onChange={setSiplId}
                options={data.sipls.map((s) => ({ value: s.id, label: s.label }))} />
            )}
          </div>
        ) : (
          <p className="self-center text-xs text-(--ink-muted)">{total > 0 ? tr("Todo el pago se aplica a facturas: no queda anticipo.") : tr("Escribe el monto pagado.")}</p>
        )}
      </section>

      <Field label={tr("Notas internas")} htmlFor="pp-notes"><Textarea id="pp-notes" rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>

      <div className="sticky bottom-0 -mx-4 flex items-center justify-between gap-2 border-t border-(--border-card) bg-white/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        <p className="text-xs text-(--ink-muted)">{tr("La app no mueve dinero: registra el pago que ya se hizo y genera su póliza.")}</p>
        <Button disabled={pending || !canSave} onClick={save}>{tr("Registrar pago")}</Button>
      </div>
    </div>
  );
}
