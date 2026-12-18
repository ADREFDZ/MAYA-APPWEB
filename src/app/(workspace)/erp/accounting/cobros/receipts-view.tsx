"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  Badge,
  Button,
  ButtonLink,
  DataTable,
  EmptyState,
  FilterSelect,
  Kpi,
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
import { Icon } from "@/components/layout/icons";
import { useRealtime } from "@/lib/realtime";
import { monthTotals, receiptAdvance, type Receipt } from "@/lib/erp/receipts";
import { money } from "../../sales/shared";
import { fmtDate } from "../../purchases/shared";
import { METHOD_LABEL } from "../pagos-proveedores/shared";
import { loadReceipt, loadReceipts } from "./actions";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";

type Tab = "todos" | "anticipo" | "anulados";

/**
 * Cobros (Customer Receipts de SPS) con el molde «Lista»: indicadores del mes por moneda, pestañas (registrados,
 * con anticipo, anulados), buscador, filtros de cliente, moneda y banco, y 50 por página. Tiempo real fila por fila
 * con el canal de cartera.
 */
export function ReceiptsView({ initialRows, params, today, canCreate, loadError }: { initialRows: Receipt[]; params: Record<string, string | undefined>; today: string; canCreate: boolean; loadError?: boolean }) {
  const tr = useTr(ERP_ACCOUNTING);
  const tl = useTrLoose(ERP_ACCOUNTING);
  const [rows, setRows] = useState(initialRows);
  const [q, setQ] = useState("");
  const [customer, setCustomer] = useState("");
  const [currency, setCurrency] = useState("");
  const [bank, setBank] = useState("");
  const [flash, setFlash] = useState<Set<string>>(new Set());

  const refetch = async (id: string) => {
    const r = await loadReceipt(id);
    if (!r.ok || !r.data) return;
    const row = r.data;
    setRows((list) => (list.some((x) => x.id === row.id) ? list.map((x) => (x.id === row.id ? row : x)) : [row, ...list]));
    setFlash((s) => new Set([...s, row.id]));
    window.setTimeout(() => setFlash((s) => { const n = new Set(s); n.delete(row.id); return n; }), 1600);
  };
  useRealtime<Record<string, unknown>>(
    ["erp:receivables:all"],
    async ({ record }) => {
      const id = record?.receipt_id;
      if (typeof id === "string" && id) await refetch(id);
    },
    {
      onResync: async () => {
        const r = await loadReceipts();
        if (r.ok && r.data) setRows(r.data);
      },
    },
  );

  const views: ListView<Tab, Receipt>[] = [
    { value: "todos", label: tr("Registrados"), test: (r) => r.status === "registrado" },
    { value: "anticipo", label: tr("Con anticipo"), params: { filtro: "anticipo" }, test: (r) => r.status === "registrado" && receiptAdvance(r) > 0 },
    { value: "anulados", label: tr("Anulados"), params: { filtro: "anulados" }, test: (r) => r.status === "anulado" },
  ];
  const { view, setView, counts, inView } = useListView(views, viewFromParams(views, params), rows);

  const bankLabel = (r: Receipt) => (r.bank_name ? `${r.bank_name} ${r.currency_code}` : null);
  const visible = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (!inView(r)) return false;
      if (customer && r.account_name !== customer) return false;
      if (currency && r.currency_code !== currency) return false;
      if (bank && bankLabel(r) !== bank) return false;
      if (!s) return true;
      return [r.folio, r.reference, r.account_name, ...r.apps.flatMap((a) => [a.folio, a.order_folio, a.delivery_folio])].some((v) => v?.toLowerCase().includes(s));
    });
  }, [rows, q, inView, customer, currency, bank]);
  const { top, shown, footer } = usePager(visible, `${q}|${customer}|${currency}|${bank}|${view}`);

  // Indicadores del mes en curso, una línea por moneda.
  const month = today.slice(0, 7);
  const monthName = new Date(`${today}T12:00:00`).toLocaleDateString("es-MX", { month: "long" });
  const totals = useMemo(() => monthTotals(rows, month), [rows, month]);
  const voidedThisMonth = rows.filter((r) => r.status === "anulado" && (r.voided_on ?? "").startsWith(month)).length;
  const sum = (k: "received" | "invoices" | "advances") => {
    const list = totals.filter(([, t]) => t[k] > 0);
    if (!list.length) return "—";
    return (
      <span className="block space-y-0.5">
        {list.map(([c, t]) => <span key={c} className={cn("block", list.length > 1 && "text-xl")}>{money(t[k], c)}</span>)}
      </span>
    );
  };
  const receivedCount = rows.filter((r) => r.status === "registrado" && r.received_on.startsWith(month)).length;

  // Total de lo que se ve, por moneda.
  const byCur = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of visible) if (r.status === "registrado") m.set(r.currency_code, (m.get(r.currency_code) ?? 0) + r.amount);
    return [...m.entries()];
  }, [visible]);

  const facet = (get: (r: Receipt) => string | null | undefined): FacetOption[] => {
    const m = new Map<string, number>();
    for (const r of rows) {
      const v = get(r);
      if (inView(r) && v) m.set(v, (m.get(v) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "es")).map(([v, n]) => ({ value: v, label: v, count: n }));
  };
  const anyFilter = !!(q.trim() || customer || currency || bank);
  const clearAll = () => { setQ(""); setCustomer(""); setCurrency(""); setBank(""); };

  const columns: DataColumn<Receipt>[] = [
    {
      key: "cobro",
      header: tr("Cobro"),
      card: "title",
      className: "w-32",
      cell: (r) => (
        <span className="block">
          <span className="block font-mono text-xs font-semibold text-(--ink)">{r.folio}</span>
          <span className="block text-xs text-(--ink-muted) max-md:hidden">{fmtDate(r.received_on)}</span>
        </span>
      ),
    },
    {
      key: "cliente",
      header: tr("Cliente"),
      card: "sub",
      className: "min-w-52",
      cell: (r) => (
        <span className="block min-w-0">
          <span className="block truncate font-medium">{r.account_name}</span>
          <span className="block truncate text-xs text-(--ink-muted)">
            {[bankLabel(r), tl(METHOD_LABEL[r.method]), r.reference].filter(Boolean).join(" · ")}
            <span className="md:hidden"> · {fmtDate(r.received_on)}</span>
          </span>
        </span>
      ),
    },
    {
      key: "aplicado",
      header: tr("Se aplicó a"),
      card: "meta",
      className: "min-w-48",
      cell: (r) => {
        const apps = r.apps.filter((a) => (r.status === "anulado" ? true : a.status === "registrado"));
        if (!apps.length) return <span className="text-(--ink-muted) max-md:hidden">—</span>;
        return (
          <span className="block text-table">
            {apps.slice(0, 2).map((a, i) => (
              <span key={a.id}>
                {i > 0 && ", "}
                <Link href={`/erp/sales/pedidos/${a.order_id}`} className="hover:underline" onClick={(e) => e.stopPropagation()}>
                  {a.kind === "factura" ? tr("Factura {f}", { f: a.delivery_folio ?? "" }) : tr("Anticipo del pedido {f}", { f: a.order_folio })}
                </Link>
              </span>
            ))}
            {apps.length > 2 && <span className="text-xs text-(--ink-muted)"> {tr("y {n} más", { n: String(apps.length - 2) })}</span>}
          </span>
        );
      },
    },
    {
      key: "monto",
      header: tr("Monto"),
      align: "right",
      card: "amount",
      className: "whitespace-nowrap",
      cell: (r) => {
        const adv = receiptAdvance(r);
        return (
          <span className="block">
            {money(r.amount, r.currency_code)}
            {r.status === "registrado" && adv > 0 && adv < r.amount && <span className="block text-xs font-normal text-(--ink-muted)">{tr("anticipo {amount}", { amount: money(adv, r.currency_code) })}</span>}
          </span>
        );
      },
    },
    {
      key: "estado",
      header: tr("Estado"),
      card: "status",
      cell: (r) =>
        r.status === "anulado" ? <Badge tone="danger">{tr("Anulado")}</Badge> : receiptAdvance(r) > 0 ? <Badge tone="info">{tr("Con anticipo")}</Badge> : <Badge tone="ok">{tr("Aplicado")}</Badge>,
    },
  ];

  return (
    <div ref={top} className="scroll-mt-6 space-y-4">
      <PageHeader
        title={tr("Cobros")}
        count={counts[view]}
        lead={tr("Todo el dinero que entra de clientes: a qué facturas o pedidos se aplicó y en qué cuenta.")}
        actions={canCreate ? <ButtonLink href="/erp/accounting/cobros/nuevo"><Icon name="plus" className="size-4" />{tr("Nuevo cobro")}</ButtonLink> : undefined}
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label={tr("Cobrado en {mes}", { mes: monthName })} value={sum("received")} context={receivedCount === 1 ? tr("1 cobro") : receivedCount ? tr("{n} cobros", { n: receivedCount }) : tr("Sin cobros este mes")} />
        <Kpi label={tr("Aplicado a facturas")} value={sum("invoices")} context={tr("Del mes")} />
        <Kpi label={tr("Como anticipo de pedidos")} value={sum("advances")} context={tr("Del mes")} />
        <Kpi label={tr("Anulados del mes")} value={voidedThisMonth || "—"} attention={voidedThisMonth > 0} context={tr("Con su reversa en la póliza")} />
      </div>
      <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Filtro de cobros")} />
      {rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-full sm:w-80">
            <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Folio, cliente, referencia o pedido…")} aria-label={tr("Buscar cobros")} />
          </div>
          <FilterSelect label={tr("Cliente")} value={customer} options={facet((r) => r.account_name)} onChange={setCustomer} />
          <FilterSelect label={tr("Moneda")} value={currency} options={facet((r) => r.currency_code)} onChange={setCurrency} />
          <FilterSelect label={tr("Banco")} value={bank} options={facet(bankLabel)} onChange={setBank} />
          {anyFilter && <Button variant="ghost" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button>}
        </div>
      )}
      <DataTable
        rows={shown}
        columns={columns}
        rowKey={(r) => r.id}
        href={(r) => `/erp/accounting/cobros/${r.id}`}
        rowClassName={(r) => cn(r.status === "anulado" && "opacity-60", flash.has(r.id) && "maya-row-flash")}
        empty={
          loadError ? (
            <EmptyState title={tr("No se pudieron cargar los cobros")} description={tr("Recarga la página; si sigue igual, avisa a Sistemas.")} />
          ) : rows.length ? (
            <EmptyState variant="search" compact title={tr("Ningún cobro coincide con la búsqueda.")} action={anyFilter ? <Button variant="secondary" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button> : undefined} />
          ) : (
            <EmptyState title={tr("Aún no hay cobros")} description={canCreate ? tr("Registra el primero con «Nuevo cobro» cuando llegue un depósito.") : undefined} />
          )
        }
        footer={
          <PagerFooter {...footer}>
            {byCur.length > 0 && (
              <span className="tabular-nums">
                {tr("Total:")}
                {byCur.map(([c, v]) => <span key={c} className="ml-2 font-medium text-(--ink)">{money(v, c)}</span>)}
              </span>
            )}
          </PagerFooter>
        }
      />
      {rows.length >= 2000 && <p className="text-xs text-(--ink-muted)">{tr("Se muestran los {n} cobros más recientes.", { n: "2000" })}</p>}
    </div>
  );
}
