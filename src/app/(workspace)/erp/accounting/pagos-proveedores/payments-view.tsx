"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Badge, EmptyRow, SearchInput, SegmentedControl, Table, TD, TH, THead, TR, cn } from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { money } from "../../sales/shared";
import { fmtDate, supplierName } from "../../purchases/shared";
import { METHOD_LABEL, PAYMENT_SELECT, paymentTotals, type PaymentRow } from "./shared";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

type Tab = "todos" | "anticipos" | "cancelados";

/** Lista de pagos con su aplicado y lo que queda como anticipo; tiempo real fila por fila. */
export function PaymentsView({ initialRows, initialTab }: { initialRows: PaymentRow[]; initialTab: Tab }) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_PURCHASES);
  const [rows, setRows] = useState(initialRows);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [q, setQ] = useState("");
  const [flash, setFlash] = useState<Set<string>>(new Set());

  const refetch = async (id: string) => {
    const { data } = await realtimeClient().from("supplier_payments").select(PAYMENT_SELECT).eq("id", id).maybeSingle();
    if (!data) return;
    const row = data as unknown as PaymentRow;
    setRows((list) => (list.some((r) => r.id === row.id) ? list.map((r) => (r.id === row.id ? row : r)) : [row, ...list]));
    setFlash((s) => new Set([...s, row.id]));
  };
  useRealtime<Record<string, unknown>>(
    ["erp:purchasing:all"],
    async ({ table, record }) => {
      if (table === "supplier_payments" && record?.id) return refetch(record.id as string);
      if (table === "supplier_payment_applications" && record?.id) {
        const { data } = await realtimeClient().from("supplier_payment_applications").select("payment_id").eq("id", record.id as string).maybeSingle();
        if (data) await refetch((data as { payment_id: string }).payment_id);
      }
    },
    {
      onResync: async () => {
        const { data } = await realtimeClient().from("supplier_payments").select(PAYMENT_SELECT).order("paid_on", { ascending: false }).order("folio", { ascending: false }).limit(2000);
        if (data) setRows(data as unknown as PaymentRow[]);
      },
    },
  );

  const withTotals = useMemo(() => rows.map((r) => ({ r, t: paymentTotals(r) })), [rows]);
  const counts = useMemo(() => ({
    todos: rows.filter((r) => r.status === "registrado").length,
    anticipos: withTotals.filter((x) => x.t.unapplied > 0).length,
    cancelados: rows.filter((r) => r.status === "cancelado").length,
  }), [rows, withTotals]);
  const visible = useMemo(() => {
    const t = q.trim().toLowerCase();
    return withTotals.filter(({ r, t: tot }) => {
      if (tab === "todos" && r.status !== "registrado") return false;
      if (tab === "anticipos" && tot.unapplied <= 0) return false;
      if (tab === "cancelados" && r.status !== "cancelado") return false;
      return !t || [r.folio, r.reference, r.accounts?.legal_name, r.accounts?.trade_name, r.purchase_orders?.folio, r.supplier_invoices?.folio].some((v) => v?.toLowerCase().includes(t));
    });
  }, [withTotals, tab, q]);
  // Anticipos por aplicar por moneda (cuadra contra la cuenta 1108 cada mes).
  const pendingByCur = useMemo(() => {
    const m = new Map<string, number>();
    for (const { r, t } of withTotals) if (t.unapplied > 0) m.set(r.currency_code, (m.get(r.currency_code) ?? 0) + t.unapplied);
    return [...m.entries()];
  }, [withTotals]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl<Tab>
          label={tr("Filtro de pagos")}
          value={tab}
          onChange={setTab}
          options={[
            { value: "todos", label: tr("Todos"), count: counts.todos },
            { value: "anticipos", label: tr("Anticipos por aplicar"), count: counts.anticipos },
            { value: "cancelados", label: tr("Cancelados"), count: counts.cancelados },
          ]}
        />
        {pendingByCur.length > 0 && (
          <p className="text-xs text-(--ink-muted)">
            {tr("Anticipos por aplicar:")} {pendingByCur.map(([c, v]) => <span key={c} className="ml-2 font-semibold tabular-nums text-(--ink)">{money(v, c)}</span>)}
          </p>
        )}
      </div>
      <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Buscar por folio, proveedor, referencia, OC o SIPL…")} aria-label={tr("Buscar pagos")} />
      <Table>
        <THead>
          <tr>
            <TH>{tr("Fecha")}</TH>
            <TH>{tr("Pago")}</TH>
            <TH>{tr("Proveedor")}</TH>
            <TH>{tr("Banco y referencia")}</TH>
            <TH className="text-right">{tr("Monto")}</TH>
            <TH className="text-right">{tr("Aplicado")}</TH>
            <TH className="text-right">{tr("Por aplicar")}</TH>
            <TH>{tr("Ligado a")}</TH>
          </tr>
        </THead>
        <tbody>
          {visible.map(({ r, t }) => (
            <TR key={r.id} className={cn(flash.has(r.id) && "maya-row-flash", r.status === "cancelado" && "opacity-60")} onAnimationEnd={() => setFlash((s) => { const n = new Set(s); n.delete(r.id); return n; })}>
              <TD className="whitespace-nowrap">{fmtDate(r.paid_on)}</TD>
              <TD className="whitespace-nowrap font-mono font-semibold"><Link href={`/erp/accounting/pagos-proveedores/${r.id}`} className="hover:underline">{r.folio}</Link>{r.status === "cancelado" && <Badge tone="danger" className="ml-2">{tr("Cancelado")}</Badge>}</TD>
              <TD className="max-w-56"><span className="block truncate" title={supplierName(r.accounts)}>{supplierName(r.accounts)}</span></TD>
              <TD className="max-w-56"><span className="block truncate">{r.bank_accounts?.bank_name ?? "—"}</span><span className="block truncate text-xs text-(--ink-muted)">{tl(METHOD_LABEL[r.method])}{r.reference ? ` · ${r.reference}` : ""}</span></TD>
              <TD className="whitespace-nowrap text-right tabular-nums">{money(r.amount, r.currency_code)}</TD>
              <TD className="whitespace-nowrap text-right tabular-nums">{t.applied ? money(t.applied, r.currency_code) : "—"}</TD>
              <TD className={cn("whitespace-nowrap text-right tabular-nums", t.unapplied > 0 && "font-semibold text-warning")}>{t.unapplied > 0 ? money(t.unapplied, r.currency_code) : "—"}</TD>
              <TD className="whitespace-nowrap">
                {r.po_id ? <Link href={`/erp/purchases/ordenes/${r.po_id}`} className="hover:underline">OC {r.purchase_orders?.folio}</Link> : r.sipl_id ? <Link href={`/erp/purchases/sipl/${r.sipl_id}`} className="hover:underline">SIPL {r.supplier_invoices?.folio}</Link> : "—"}
              </TD>
            </TR>
          ))}
          {!visible.length && <EmptyRow colSpan={8}>{tab === "anticipos" ? tr("No hay anticipos por aplicar.") : tr("Sin pagos aquí.")}</EmptyRow>}
        </tbody>
      </Table>
    </div>
  );
}
