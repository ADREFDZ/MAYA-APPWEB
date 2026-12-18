"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { Alert, Badge, Button, Checkbox, cn, Combobox, Field, FieldError, Input, Select, Textarea, useToast } from "@/components/ui";
import { money } from "../../../sales/shared";
import { fmtDate } from "../../../purchases/shared";
import { METHODS, METHOD_LABEL, type PayMethod } from "../../pagos-proveedores/shared";
import { autoApply, daysLate, invKey, ordKey, r2, receiptTotals, roundingCandidates, ROUNDING_MAX, type OpenDocs } from "@/lib/erp/receipts";
import { createReceipt, loadOpenDocs } from "../actions";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";

export type ReceiptFormData = {
  customers: { id: string; name: string; code: string | null; currencies: string[] }[];
  banks: { id: string; bank_name: string; currency_code: string; account_number: string | null; ledger_account: string | null }[];
  rates: Record<string, number | null>;
  today: string;
};
const num = (v: string | undefined) => (v && Number.isFinite(Number(v)) ? Number(v) : 0);
const fmt2 = (n: number) => n.toFixed(2);

/** Nuevo cobro: cliente y cuenta → facturas con saldo y pedidos abiertos en esa moneda → todo el monto se aplica. */
export function ReceiptForm({ data, presetCustomer }: { data: ReceiptFormData; presetCustomer: string | null }) {
  const tr = useTr(ERP_ACCOUNTING);
  const tl = useTrLoose(ERP_ACCOUNTING);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [requestKey] = useState(() => crypto.randomUUID());
  const [customer, setCustomer] = useState<string | null>(data.customers.some((c) => c.id === presetCustomer) ? presetCustomer : null);
  const [bankId, setBankId] = useState("");
  const [receivedOn, setReceivedOn] = useState(data.today);
  const [method, setMethod] = useState<PayMethod>("transferencia");
  const [reference, setReference] = useState("");
  const [amount, setAmount] = useState("");
  const [rate, setRate] = useState("");
  const [notes, setNotes] = useState("");
  const [docs, setDocs] = useState<OpenDocs | null>(null);
  const [loading, setLoading] = useState(false);
  const [apply, setApply] = useState<Record<string, string>>({});
  const [skipRound, setSkipRound] = useState<Set<string>>(new Set());

  const cust = data.customers.find((c) => c.id === customer) ?? null;
  const bank = data.banks.find((b) => b.id === bankId) ?? null;
  const currency = bank?.currency_code ?? null;

  // Cuenta sugerida: la primera en una moneda en la que el cliente debe.
  useEffect(() => {
    if (!cust) return;
    setBankId((cur) => {
      const now = data.banks.find((b) => b.id === cur);
      if (now && cust.currencies.includes(now.currency_code)) return cur;
      return (data.banks.find((b) => cust.currencies.includes(b.currency_code)) ?? data.banks[0])?.id ?? "";
    });
  }, [cust, data.banks]);
  // Tipo de cambio del día para la moneda de la cuenta.
  useEffect(() => {
    setRate(currency && currency !== "MXN" && data.rates[currency] ? String(data.rates[currency]) : "");
  }, [currency, data.rates]);
  // Facturas y pedidos del cliente en la moneda de la cuenta.
  useEffect(() => {
    setApply({});
    setSkipRound(new Set());
    if (!customer || !currency) return setDocs(null);
    let live = true;
    setLoading(true);
    loadOpenDocs(customer, currency).then((r) => {
      if (!live) return;
      setLoading(false);
      if (!r.ok) return void toast.error(r.error);
      setDocs(r.data!);
    });
    return () => { live = false; };
  }, [customer, currency, toast]);

  const applyNum = useMemo(() => Object.fromEntries(Object.entries(apply).map(([k, v]) => [k, num(v)])), [apply]);
  const total = r2(num(amount));
  const { applied, left } = receiptTotals(total, applyNum);
  const invoices = docs?.invoices ?? [];
  const orders = docs?.orders ?? [];
  const overInv = (id: string, balance: number) => (applyNum[invKey(id)] ?? 0) > balance + 0.004;
  const overOrd = (id: string, room: number) => (applyNum[ordKey(id)] ?? 0) > room + 0.004;
  const badLines = invoices.some((i) => overInv(i.id, i.balance)) || orders.some((o) => overOrd(o.id, o.room));
  const rounds = roundingCandidates(invoices, applyNum);
  const roundsOn = rounds.filter((x) => !skipRound.has(x.invoice.id));
  const needsRate = !!currency && currency !== "MXN";
  // Pedidos por confirmar que llegan a su anticipo mínimo con este cobro.
  const confirms = orders.filter((o) => o.min_needed > 0 && (applyNum[ordKey(o.id)] ?? 0) >= o.min_needed - 0.004);
  const canSave = !!cust && !!bank && total > 0 && Math.abs(left) < 0.005 && applied > 0 && !badLines && (!needsRate || num(rate) > 0) && !!receivedOn;

  const runAuto = () => {
    const a = autoApply(total, invoices, orders);
    setApply(Object.fromEntries(Object.entries(a).map(([k, v]) => [k, fmt2(v)])));
    setSkipRound(new Set());
  };
  const setLine = (k: string, v: string) => setApply((a) => ({ ...a, [k]: v }));

  const save = () =>
    start(async () => {
      const r = await createReceipt({
        request_key: requestKey,
        account_id: customer,
        bank_account_id: bankId,
        received_on: receivedOn,
        method,
        reference,
        amount: total,
        exchange_rate: needsRate ? rate : null,
        notes,
        applications: [
          ...invoices.filter((i) => (applyNum[invKey(i.id)] ?? 0) > 0).map((i) => ({ invoice_id: i.id, order_id: null, amount: applyNum[invKey(i.id)] })),
          ...orders.filter((o) => (applyNum[ordKey(o.id)] ?? 0) > 0).map((o) => ({ invoice_id: null, order_id: o.id, amount: applyNum[ordKey(o.id)] })),
        ],
        roundings: roundsOn.map((x) => ({ invoice_id: x.invoice.id, amount: x.residue })),
      });
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Cobro registrado"));
      router.replace(`/erp/accounting/cobros/${r.data!.id}`);
    });

  const cur = currency ?? "MXN";
  return (
    <div className="space-y-5">
      <section className="grid gap-4 rounded-2xl border border-(--border-card) bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1.5 sm:col-span-2">
          <p className="text-xs font-medium text-(--ink-muted)">{tr("Cliente")}</p>
          <Combobox label={tr("Cliente")} placeholder={tr("Busca el cliente…")} searchable value={customer} onChange={setCustomer}
            emptyText={tr("Solo aparecen clientes con facturas por cobrar o pedidos abiertos.")}
            options={data.customers.map((c) => ({ value: c.id, label: c.name, hint: [c.code, c.currencies.join(" · ")].filter(Boolean).join(" · ") }))} />
        </div>
        <Field label={tr("Cuenta donde entró")} htmlFor="cb-bank">
          <Select id="cb-bank" value={bankId} onChange={(e) => setBankId(e.target.value)}>
            {!bankId && <option value="">{tr("Elige la cuenta…")}</option>}
            {data.banks.map((b) => <option key={b.id} value={b.id}>{b.bank_name} · {b.currency_code}{b.account_number ? ` · ${b.account_number.slice(-4)}` : ""}</option>)}
          </Select>
        </Field>
        <Field label={tr("Fecha del depósito")} htmlFor="cb-date"><Input id="cb-date" type="date" max={data.today} value={receivedOn} onChange={(e) => setReceivedOn(e.target.value)} /></Field>
        <Field label={tr("Método")} htmlFor="cb-method">
          <Select id="cb-method" value={method} onChange={(e) => setMethod(e.target.value as PayMethod)}>{METHODS.map((m) => <option key={m} value={m}>{tl(METHOD_LABEL[m])}</option>)}</Select>
        </Field>
        <Field label={tr("Referencia del banco")} htmlFor="cb-ref"><Input id="cb-ref" maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} placeholder={tr("Folio, rastreo o cheque")} /></Field>
        <Field label={currency ? tr("Monto recibido ({cur})", { cur: currency }) : tr("Monto recibido")} htmlFor="cb-amount">
          <Input id="cb-amount" inputMode="decimal" className="text-right" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        {needsRate ? (
          <Field label={tr("Tipo de cambio (MXN por {cur})", { cur: currency ?? "" })} htmlFor="cb-rate"><Input id="cb-rate" inputMode="decimal" className="text-right" value={rate} onChange={(e) => setRate(e.target.value)} /></Field>
        ) : (
          <div className="flex items-end">
            <Button variant="secondary" className="w-full" disabled={!docs || total <= 0} onClick={runAuto}>{tr("Aplicar a lo más antiguo")}</Button>
          </div>
        )}
        {needsRate && (
          <div className="flex items-end sm:col-span-2 lg:col-span-4 lg:justify-end">
            <Button variant="secondary" className="max-lg:w-full" disabled={!docs || total <= 0} onClick={runAuto}>{tr("Aplicar a lo más antiguo")}</Button>
          </div>
        )}
        {bank && !bank.ledger_account && <Alert tone="warning" className="sm:col-span-2 lg:col-span-4">{tr("Esta cuenta bancaria no tiene cuenta contable: el cobro se guarda, pero su póliza queda pendiente.")}</Alert>}
      </section>

      <section className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-(--ink)">{currency ? tr("Aplicar a facturas y pedidos en {cur}", { cur: currency }) : tr("Aplicar a facturas y pedidos")}</h2>
          {docs && (invoices.length > 0 || orders.length > 0) && <p className="text-xs text-(--ink-muted)">{tr("Se llena de lo más vencido a lo más nuevo; puedes cambiar cualquier importe.")}</p>}
        </div>
        {!customer ? (
          <p className="text-xs text-(--ink-muted)">{tr("Elige el cliente para ver sus facturas con saldo y sus pedidos abiertos.")}</p>
        ) : !currency ? (
          <p className="text-xs text-(--ink-muted)">{tr("Elige la cuenta donde entró el depósito.")}</p>
        ) : loading || !docs ? (
          <p className="text-xs text-(--ink-muted)">{tr("Cargando documentos…")}</p>
        ) : !invoices.length && !orders.length ? (
          <Alert tone="info">{tr("El cliente no tiene facturas con saldo ni pedidos abiertos en {cur}. Revisa la cuenta: el depósito debe entrar en la moneda de lo que paga.", { cur: currency })}</Alert>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-(--border-card) bg-white">
            <table className="w-full min-w-[820px] text-xs">
              <thead className="bg-(--surface-subtle) text-(--ink-muted)">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">{tr("Documento")}</th>
                  <th className="px-3 py-2 text-left font-medium">{tr("Fecha")}</th>
                  <th className="px-3 py-2 text-left font-medium">{tr("Vence")}</th>
                  <th className="px-3 py-2 text-right font-medium">{tr("Total")}</th>
                  <th className="px-3 py-2 text-right font-medium">{tr("Saldo")}</th>
                  <th className="w-48 px-3 py-2 text-right font-medium">{tr("Aplicar")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-(--border-card)">
                {invoices.map((i) => {
                  const k = invKey(i.id);
                  const late = daysLate(i.due, data.today);
                  return (
                    <tr key={k}>
                      <td className="px-3 py-2">
                        <span className="font-medium text-(--ink)">{tr("Factura de la remisión {f}", { f: i.delivery_folio })}</span>
                        <span className="block text-(--ink-muted)">{tr("Pedido {f}", { f: i.order_folio })} · UUID {i.cfdi_uuid.slice(0, 8).toUpperCase()}</span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">{fmtDate(i.date)}</td>
                      <td className="whitespace-nowrap px-3 py-2">
                        {fmtDate(i.due)}
                        {late > 0 && <Badge tone="warning" className="ml-2">{late === 1 ? tr("1 día vencida") : tr("{n} días vencida", { n: late })}</Badge>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(i.total, cur)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(i.balance, cur)}</td>
                      <td className="px-3 py-2">
                        <div className="flex items-center justify-end gap-1">
                          <Input aria-label={tr("Aplicar a la factura de la remisión {f}", { f: i.delivery_folio })} inputMode="decimal" className={cn("w-28 text-right", overInv(i.id, i.balance) && "border-danger")}
                            value={apply[k] ?? ""} onChange={(e) => setLine(k, e.target.value)} />
                          <Button size="sm" variant="ghost" onClick={() => setLine(k, fmt2(i.balance))}>{tr("Todo")}</Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {orders.map((o) => {
                  const k = ordKey(o.id);
                  return (
                    <tr key={k}>
                      <td className="px-3 py-2">
                        <span className="font-medium text-(--ink)">{tr("Anticipo · Pedido {f}", { f: o.folio })}</span>
                        <span className="block text-(--ink-muted)">
                          {[o.project, o.status === "por_confirmar" ? tr("Por confirmar") : tr("Confirmado")].filter(Boolean).join(" · ")}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">{fmtDate(o.date)}</td>
                      <td className="px-3 py-2 text-(--ink-muted)">—</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(o.total, cur)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                        {money(o.room, cur)}
                        {o.min_needed > 0 && <span className="block text-(--ink-muted)">{tr("anticipo mínimo {amount}", { amount: money(o.min_needed, cur) })}</span>}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex items-center justify-end gap-1">
                          <Input aria-label={tr("Anticipo al pedido {f}", { f: o.folio })} inputMode="decimal" className={cn("w-28 text-right", overOrd(o.id, o.room) && "border-danger")}
                            value={apply[k] ?? ""} onChange={(e) => setLine(k, e.target.value)} />
                          <Button size="sm" variant="ghost" disabled={left <= 0} onClick={() => setLine(k, fmt2(r2(Math.min(o.room, (applyNum[k] ?? 0) + Math.max(left, 0)))))}>{tr("Resto")}</Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="grid gap-4 rounded-2xl border border-(--border-card) bg-white p-4 text-sm lg:grid-cols-[1fr_1.4fr]">
        <dl className="space-y-1.5">
          <div className="flex justify-between"><dt className="text-(--ink-muted)">{tr("Monto recibido")}</dt><dd className="tabular-nums">{money(total, cur)}</dd></div>
          <div className="flex justify-between"><dt className="text-(--ink-muted)">{tr("Aplicado")}</dt><dd className="tabular-nums">{money(applied, cur)}</dd></div>
          <div className="flex justify-between border-t border-(--border-card) pt-1.5 font-semibold">
            <dt>{left < 0 ? tr("Aplicado de más") : tr("Falta por aplicar")}</dt>
            <dd className={cn("tabular-nums", Math.abs(left) >= 0.005 && "text-danger")}>{money(Math.abs(left), cur)}</dd>
          </div>
          {needsRate && num(rate) > 0 && <div className="flex justify-between text-xs text-(--ink-muted)"><dt>{tr("En pesos")}</dt><dd className="tabular-nums">{money(r2(total * num(rate)), "MXN")}</dd></div>}
          {badLines && <FieldError className="mt-0">{tr("Un documento recibe más que su saldo.")}</FieldError>}
        </dl>
        <div className="space-y-3">
          {rounds.length > 0 &&
            rounds.map((x) => (
              <div key={x.invoice.id} className="space-y-2 rounded-xl bg-(--surface-subtle) px-3 py-2.5">
                <p className="text-xs text-(--ink-muted)">{tr("La factura de la remisión {f} queda con un saldo de {amount}.", { f: x.invoice.delivery_folio, amount: money(x.residue, cur) })}</p>
                <Checkbox
                  checked={!skipRound.has(x.invoice.id)}
                  onChange={(e) => setSkipRound((s) => { const n = new Set(s); if (e.target.checked) n.delete(x.invoice.id); else n.add(x.invoice.id); return n; })}
                  label={tr("Cerrar la diferencia de {amount} como ajuste por redondeo", { amount: money(x.residue, cur) })}
                />
              </div>
            ))}
          <p className="text-xs text-(--ink-muted)">
            {left > 0.004 && applied > 0
              ? tr("Asigna lo que falta a una factura o como anticipo de un pedido: ningún cobro queda sin documento.")
              : tr("Todo el monto se aplica: lo que no va a una factura queda como anticipo de un pedido. Los saldos de hasta {max} se pueden cerrar como redondeo.", { max: money(ROUNDING_MAX, cur) })}
          </p>
          {confirms.map((o) => (
            <p key={o.id} className="text-xs font-medium text-(--ink)">{tr("El pedido {f} queda confirmado con este anticipo.", { f: o.folio })}</p>
          ))}
          {needsRate && <p className="text-xs text-(--ink-muted)">{tr("Si la factura se registró a otro tipo de cambio, la póliza calcula la diferencia cambiaria.")}</p>}
        </div>
      </section>

      <Field label={tr("Notas internas")} htmlFor="cb-notes"><Textarea id="cb-notes" rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>

      <div className="sticky bottom-0 -mx-4 flex items-center justify-between gap-2 border-t border-(--border-card) bg-white/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        <p className="text-xs text-(--ink-muted)">{tr("La app no mueve dinero: registra el depósito que ya llegó y genera su póliza.")}</p>
        <Button disabled={pending || !canSave} onClick={save}>{tr("Registrar cobro")}</Button>
      </div>
    </div>
  );
}
