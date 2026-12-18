"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  Button,
  ButtonLink,
  DataTable,
  EmptyState,
  FilterSelect,
  Kpi,
  MenuItem,
  MoreMenu,
  PageHeader,
  PagerFooter,
  SearchInput,
  ViewTabs,
  cn,
  useListView,
  usePager,
  viewFromParams,
  type DataColumn,
  type FacetOption,
  type ListView,
} from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { useTr } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import { SCHEDULED_LIST_SELECT, type ScheduledRow } from "@/lib/erp/scheduled-payments";
import { bucketOf, daysFrom, todayMx } from "@/lib/tasks";
import { money } from "../../sales/shared";
import { fmtDate, supplierName } from "../../purchases/shared";
import { ScheduledBadge } from "../../purchases/scheduled-payments-card";
import { CancelScheduledDialog, EditScheduledDialog, payHref, usePayers } from "../../purchases/scheduled-payments-ui";

type Tab = "porpagar" | "pagados" | "cancelados";

const docOf = (r: ScheduledRow) =>
  r.po_id ? { href: `/erp/purchases/ordenes/${r.po_id}`, text: `OC ${r.purchase_orders?.folio ?? ""}` } : { href: `/erp/purchases/sipl/${r.sipl_id}`, text: `SIPL ${r.supplier_invoices?.folio ?? ""}` };

/** Suma por moneda: «USD 12,450.00 · MXN 18,400.00». */
function byCurrency(rows: ScheduledRow[]) {
  const m = new Map<string, number>();
  for (const r of rows) m.set(r.currency_code, (m.get(r.currency_code) ?? 0) + Number(r.amount));
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

/**
 * Pagos programados (ADR-120) con el molde «Lista»: lo vencido, esta semana y los próximos 30 días arriba (por
 * moneda), pestañas Por pagar / Pagados / Cancelados, filtros de proveedor, moneda y quién paga, y en cada renglón
 * «Cambiar» y «Registrar pago». Tiempo real fila por fila.
 */
export function ScheduledView({ initialRows, params, canManage, canPay, loadError }: { initialRows: ScheduledRow[]; params: Record<string, string | undefined>; canManage: boolean; canPay: boolean; loadError?: boolean }) {
  const tr = useTr(ERP_PURCHASES);
  const payers = usePayers();
  const names = useMemo(() => Object.fromEntries(payers.map((p) => [p.id, p.name])), [payers]);
  const [rows, setRows] = useState(initialRows);
  const [q, setQ] = useState("");
  const [supplier, setSupplier] = useState("");
  const [currency, setCurrency] = useState("");
  const [payer, setPayer] = useState("");
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<ScheduledRow | null>(null);
  const [cancelling, setCancelling] = useState<ScheduledRow | null>(null);

  const refetch = async (id: string) => {
    const { data } = await realtimeClient().from("scheduled_payments").select(SCHEDULED_LIST_SELECT).eq("id", id).maybeSingle();
    if (!data) return;
    const row = data as unknown as ScheduledRow;
    setRows((list) => (list.some((r) => r.id === row.id) ? list.map((r) => (r.id === row.id ? row : r)) : [...list, row].sort((a, b) => a.due_date.localeCompare(b.due_date))));
    setFlash((s) => new Set([...s, row.id]));
    window.setTimeout(() => setFlash((s) => { const n = new Set(s); n.delete(row.id); return n; }), 1600);
  };
  const resync = async () => {
    const { data } = await realtimeClient().from("scheduled_payments").select(SCHEDULED_LIST_SELECT).order("due_date").limit(2000);
    if (data) setRows(data as unknown as ScheduledRow[]);
  };
  useRealtime<Record<string, unknown>>(["erp:purchasing:all"], ({ table, record }) => {
    if (table === "scheduled_payments" && record?.id) void refetch(record.id as string);
  }, { onResync: resync });

  const today = todayMx();
  const views: ListView<Tab, ScheduledRow>[] = [
    { value: "porpagar", label: tr("Por pagar"), test: (r) => r.status === "programado" },
    { value: "pagados", label: tr("Pagados"), params: { filtro: "pagados" }, test: (r) => r.status === "pagado" },
    { value: "cancelados", label: tr("Cancelados"), params: { filtro: "cancelados" }, test: (r) => r.status === "cancelado" },
  ];
  const { view, setView, counts, inView } = useListView(views, viewFromParams(views, params), rows);

  const visible = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = rows.filter((r) => {
      if (!inView(r)) return false;
      if (supplier && supplierName(r.accounts) !== supplier) return false;
      if (currency && r.currency_code !== currency) return false;
      if (payer && (names[r.payer_id] ?? "—") !== payer) return false;
      if (!s) return true;
      return [r.concept, r.accounts?.legal_name, r.accounts?.trade_name, r.purchase_orders?.folio, r.supplier_invoices?.folio, r.supplier_payments?.folio].some((v) => v?.toLowerCase().includes(s));
    });
    // Pagados: lo más reciente primero.
    return view === "porpagar" ? list : [...list].sort((a, b) => (b.paid_at ?? b.due_date).localeCompare(a.paid_at ?? a.due_date));
  }, [rows, q, inView, supplier, currency, payer, names, view]);
  const { top, shown, footer } = usePager(visible, `${q}|${supplier}|${currency}|${payer}|${view}`);

  // Resumen (sobre lo que se ve en filtros de proveedor y moneda, sin la pestaña).
  const open = rows.filter((r) => r.status === "programado" && (!supplier || supplierName(r.accounts) === supplier) && (!currency || r.currency_code === currency));
  const overdue = open.filter((r) => bucketOf(r.due_date, today) === "vencido");
  const week = open.filter((r) => { const d = daysFrom(r.due_date, today); return d >= 0 && d <= 7; });
  const month = open.filter((r) => { const d = daysFrom(r.due_date, today); return d > 7 && d <= 30; });
  const monthStart = `${today.slice(0, 7)}-01`;
  const paidMonth = rows.filter((r) => r.status === "pagado" && (r.paid_at ?? "").slice(0, 10) >= monthStart && (!supplier || supplierName(r.accounts) === supplier) && (!currency || r.currency_code === currency));
  const sumText = (list: ScheduledRow[]) => (list.length ? byCurrency(list).map(([c, v]) => money(v, c)).join(" · ") : "—");
  const nText = (n: number) => (n === 1 ? tr("1 pago") : tr("{n} pagos", { n }));

  const facet = (get: (r: ScheduledRow) => string | null | undefined): FacetOption[] => {
    const m = new Map<string, number>();
    for (const r of rows) {
      const v = get(r);
      if (inView(r) && v && v !== "—") m.set(v, (m.get(v) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "es")).map(([v, n]) => ({ value: v, label: v, count: n }));
  };
  const anyFilter = !!(q.trim() || supplier || currency || payer);
  const clearAll = () => { setQ(""); setSupplier(""); setCurrency(""); setPayer(""); };

  const columns: DataColumn<ScheduledRow>[] = [
    { key: "fecha", header: tr("Fecha"), card: "status", className: "w-28 whitespace-nowrap", cell: (r) => <ScheduledBadge s={r} today={today} /> },
    {
      key: "proveedor",
      header: tr("Proveedor"),
      card: "title",
      className: "min-w-48",
      cell: (r) => <span className="block truncate font-medium text-(--ink)">{supplierName(r.accounts)}</span>,
    },
    {
      key: "concepto",
      header: tr("Concepto · documento"),
      card: "sub",
      className: "min-w-56",
      cell: (r) => {
        const d = docOf(r);
        return (
          <span className="block min-w-0 text-table">
            <span className="block truncate">{r.concept}</span>
            <span className="block text-xs text-(--ink-muted)">
              <Link href={d.href} className="font-mono hover:underline">{d.text}</Link>
              {r.status !== "programado" && ` · ${fmtDate(r.due_date)}`}
              {r.status === "pagado" && r.payment_id && <> · <Link href={`/erp/accounting/pagos-proveedores/${r.payment_id}`} className="font-mono hover:underline">{r.supplier_payments?.folio}</Link></>}
              {r.status === "cancelado" && r.cancel_reason && ` · ${r.cancel_reason}`}
            </span>
          </span>
        );
      },
    },
    { key: "monto", header: tr("Monto"), align: "right", card: "amount", className: "whitespace-nowrap", cell: (r) => money(r.amount, r.currency_code) },
    { key: "paga", header: tr("Paga"), card: "meta", className: "whitespace-nowrap", cell: (r) => names[r.payer_id] ?? "—" },
    {
      key: "acciones",
      header: <span className="sr-only">{tr("Acciones")}</span>,
      card: "foot",
      className: "w-px whitespace-nowrap",
      cell: (r) =>
        r.status === "programado" ? (
          <span className="flex items-center justify-end gap-1">
            {canPay && <ButtonLink size="sm" variant="secondary" href={payHref(r)}>{tr("Registrar pago")}</ButtonLink>}
            {canManage && (
              <MoreMenu quiet label={tr("Opciones del pago programado")}>
                {(close) => (
                  <>
                    <MenuItem onClick={() => { close(); setEditing(r); }}>{tr("Cambiar fecha o monto")}</MenuItem>
                    <MenuItem tone="danger" onClick={() => { close(); setCancelling(r); }}>{tr("Cancelar pago programado")}</MenuItem>
                  </>
                )}
              </MoreMenu>
            )}
          </span>
        ) : null,
    },
  ];

  return (
    <div ref={top} className="scroll-mt-6 space-y-4">
      <PageHeader
        title={tr("Pagos programados")}
        count={counts[view]}
        lead={tr("Cuándo y cuánto se le paga a cada proveedor. Se programan en la OC o la SIPL y se cierran al registrar el pago.")}
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label={tr("Vencidos")} value={sumText(overdue)} attention={overdue.length > 0} context={overdue.length ? nText(overdue.length) : tr("Nada vencido")} />
        <Kpi label={tr("Próximos 7 días")} value={sumText(week)} context={nText(week.length)} />
        <Kpi label={tr("Del día 8 al 30")} value={sumText(month)} context={nText(month.length)} />
        <Kpi label={tr("Pagados este mes")} value={sumText(paidMonth)} context={nText(paidMonth.length)} />
      </div>
      <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Filtro de pagos programados")} />
      {rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-full sm:w-80">
            <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Concepto, proveedor, OC o SIPL…")} aria-label={tr("Buscar pagos programados")} />
          </div>
          <FilterSelect label={tr("Proveedor")} value={supplier} options={facet((r) => supplierName(r.accounts))} onChange={setSupplier} />
          <FilterSelect label={tr("Moneda")} value={currency} options={facet((r) => r.currency_code)} onChange={setCurrency} />
          <FilterSelect label={tr("Quién paga")} value={payer} options={facet((r) => names[r.payer_id])} onChange={setPayer} />
          {anyFilter && <Button variant="ghost" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button>}
        </div>
      )}
      <DataTable
        rows={shown}
        columns={columns}
        rowKey={(r) => r.id}
        rowClassName={(r) => cn(r.status === "cancelado" && "opacity-60", flash.has(r.id) && "maya-row-flash")}
        empty={
          loadError ? (
            <EmptyState title={tr("No se pudieron cargar los pagos programados")} description={tr("Recarga la página; si sigue igual, avisa a Sistemas.")} />
          ) : rows.length ? (
            <EmptyState variant="search" compact title={view === "porpagar" && !anyFilter ? tr("No hay pagos por hacer.") : tr("Ningún pago coincide con la búsqueda.")} action={anyFilter ? <Button variant="secondary" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button> : undefined} />
          ) : (
            <EmptyState title={tr("Aún no hay pagos programados")} description={tr("Prográmalos desde la orden de compra o la SIPL, con las condiciones del proveedor.")} />
          )
        }
        footer={
          <PagerFooter {...footer}>
            {visible.length > 0 && (
              <span className="tabular-nums">
                {tr("Total:")}
                {byCurrency(visible).map(([c, v]) => <span key={c} className="ml-2 font-medium text-(--ink)">{money(v, c)}</span>)}
              </span>
            )}
          </PagerFooter>
        }
      />
      {editing && <EditScheduledDialog item={editing} onClose={() => setEditing(null)} onDone={() => refetch(editing.id)} />}
      {cancelling && <CancelScheduledDialog item={cancelling} onClose={() => setCancelling(null)} onDone={() => refetch(cancelling.id)} />}
    </div>
  );
}
